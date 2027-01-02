// Package redisgeo implements the hot courier state of fleet-dispatch-engine on Redis:
//
//	fleet:geo:available        GEO set with the couriers that are ONLINE (GEOSEARCH for HU-01)
//	fleet:courier:{courierId}  HASH status, load, trip, rating, lat, lon, lastSeen (24 h TTL, refreshed)
//	fleet:lock:courier:{id}    STRING with the trip id holding an offer to the courier (PX, longer than the offer)
//
// Multi-key updates run in Lua scripts so they are atomic.
package redisgeo

import (
	"context"
	"fmt"
	"strconv"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

const (
	// GeoKey is the GEO set of available couriers.
	GeoKey = "fleet:geo:available"
	// courierTTL keeps the state of couriers that stopped reporting for a day at most.
	courierTTL = 24 * time.Hour
)

// CourierKey is the hash with the state of a courier.
func CourierKey(courierID string) string { return "fleet:courier:" + courierID }

// LockKey reserves a courier for one offer.
func LockKey(courierID string) string { return "fleet:lock:courier:" + courierID }

// Store implements ports.GeoIndex and ports.CourierStore.
type Store struct {
	rdb *redis.Client
}

var (
	_ ports.GeoIndex     = (*Store)(nil)
	_ ports.CourierStore = (*Store)(nil)
)

// New wraps a Redis client.
func New(rdb *redis.Client) *Store { return &Store{rdb: rdb} }

// NewClient creates a Redis client for addr (host:port) with short timeouts: the whole dispatch
// has a 400 ms budget.
func NewClient(addr string) *redis.Client {
	return redis.NewClient(&redis.Options{
		Addr:         addr,
		DialTimeout:  2 * time.Second,
		ReadTimeout:  500 * time.Millisecond,
		WriteTimeout: 500 * time.Millisecond,
		PoolSize:     20,
		MinIdleConns: 2,
	})
}

// Ping checks the connection (readiness).
func (s *Store) Ping(ctx context.Context) error { return s.rdb.Ping(ctx).Err() }

// Nearby runs GEOSEARCH FROMLONLAT ... BYRADIUS radiusKm km ASC COUNT limit WITHDIST.
func (s *Store) Nearby(ctx context.Context, origin domain.GeoPoint, radiusKm float64, limit int) ([]domain.Candidate, error) {
	locs, err := s.rdb.GeoSearchLocation(ctx, GeoKey, &redis.GeoSearchLocationQuery{
		GeoSearchQuery: redis.GeoSearchQuery{
			Longitude:  origin.Lon,
			Latitude:   origin.Lat,
			Radius:     radiusKm,
			RadiusUnit: "km",
			Sort:       "ASC",
			Count:      limit,
		},
		WithDist: true,
	}).Result()
	if err != nil {
		return nil, err
	}
	out := make([]domain.Candidate, len(locs))
	for i, l := range locs {
		out[i] = domain.Candidate{CourierID: l.Name, DistanceKm: l.Dist}
	}
	return out, nil
}

// CandidateStats reads the active load and the rating of every courier in one pipeline. A courier without
// data counts as free, with DefaultRating.
func (s *Store) CandidateStats(ctx context.Context, courierIDs []string) ([]ports.CourierStats, error) {
	if len(courierIDs) == 0 {
		return nil, nil
	}
	replies := make([]*redis.SliceCmd, len(courierIDs))
	if _, err := s.rdb.Pipelined(ctx, func(p redis.Pipeliner) error {
		for i, id := range courierIDs {
			replies[i] = p.HMGet(ctx, CourierKey(id), "load", "rating")
		}
		return nil
	}); err != nil {
		return nil, err
	}
	out := make([]ports.CourierStats, len(courierIDs))
	for i, reply := range replies {
		out[i] = parseStats(reply.Val())
	}
	return out, nil
}

// parseStats converts the load and the rating of a courier hash.
func parseStats(vals []any) ports.CourierStats {
	stats := ports.CourierStats{Rating: domain.DefaultRating}
	var err error
	if v, ok := vals[0].(string); ok {
		if stats.ActiveLoad, err = strconv.Atoi(v); err != nil {
			return ports.CourierStats{Err: fmt.Errorf("load %q: %w", v, err)}
		}
	}
	if v, ok := vals[1].(string); ok {
		if stats.Rating, err = strconv.ParseFloat(v, 64); err != nil {
			return ports.CourierStats{Err: fmt.Errorf("rating %q: %w", v, err)}
		}
	}
	return stats
}

// lockFirstFreeScript locks the first courier of the list without a lock or an active trip. Both are
// checked in the same step: MarkAssigned sets the trip and deletes the lock at once, so no courier looks
// free in between. It returns the position in the list, or 0.
// KEYS: the locks, then the courier hashes in the same order. ARGV: trip id, ttl (ms), max active trips.
var lockFirstFreeScript = redis.NewScript(`
local n = #KEYS / 2
for i = 1, n do
  if redis.call('EXISTS', KEYS[i]) == 0 then
    local load = tonumber(redis.call('HGET', KEYS[n + i], 'load') or 0)
    if load and load < tonumber(ARGV[3]) then
      redis.call('SET', KEYS[i], ARGV[1], 'PX', ARGV[2])
      return i
    end
  end
end
return 0`)

// LockFirstFree reserves the first free courier of the list for the trip.
func (s *Store) LockFirstFree(ctx context.Context, courierIDs []string, tripID string, ttl time.Duration) (string, error) {
	n := len(courierIDs)
	if n == 0 {
		return "", nil
	}
	keys := make([]string, 2*n)
	for i, id := range courierIDs {
		keys[i], keys[n+i] = LockKey(id), CourierKey(id)
	}
	position, err := lockFirstFreeScript.Run(ctx, s.rdb, keys, tripID, ttl.Milliseconds(), domain.MaxActiveTrips).Int()
	if err != nil || position == 0 {
		return "", err
	}
	return courierIDs[position-1], nil
}

// releaseScript deletes the lock only if it still belongs to the trip (compare and delete).
var releaseScript = redis.NewScript(`
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0`)

// ReleaseLock removes the lock of the courier if tripID holds it.
func (s *Store) ReleaseLock(ctx context.Context, courierID, tripID string) error {
	return releaseScript.Run(ctx, s.rdb, []string{LockKey(courierID)}, tripID).Err()
}

// availabilityScript stores the status; an ONLINE courier re-enters the index at its last known
// position, any other status leaves it.
// KEYS: courier hash, geo set. ARGV: status, now (ms), courier id, ttl (s).
var availabilityScript = redis.NewScript(`
redis.call('HSET', KEYS[1], 'status', ARGV[1], 'lastSeen', ARGV[2])
redis.call('EXPIRE', KEYS[1], ARGV[4])
if ARGV[1] == 'ONLINE' then
  local pos = redis.call('HMGET', KEYS[1], 'lon', 'lat')
  if pos[1] and pos[2] then
    redis.call('GEOADD', KEYS[2], pos[1], pos[2], ARGV[3])
  end
else
  redis.call('ZREM', KEYS[2], ARGV[3])
end
return 1`)

// SetAvailability stores the availability reported on couriers/{id}/status.
func (s *Store) SetAvailability(ctx context.Context, courierID string, a domain.Availability, at time.Time) error {
	return availabilityScript.Run(ctx, s.rdb, []string{CourierKey(courierID), GeoKey},
		string(a), at.UnixMilli(), courierID, int(courierTTL.Seconds())).Err()
}

// positionScript stores the position and indexes it only while the courier is ONLINE.
// KEYS: courier hash, geo set. ARGV: lon, lat, now (ms), courier id, ttl (s).
var positionScript = redis.NewScript(`
redis.call('HSET', KEYS[1], 'lon', ARGV[1], 'lat', ARGV[2], 'lastSeen', ARGV[3])
redis.call('EXPIRE', KEYS[1], ARGV[5])
if redis.call('HGET', KEYS[1], 'status') == 'ONLINE' then
  redis.call('GEOADD', KEYS[2], ARGV[1], ARGV[2], ARGV[4])
  return 1
end
return 0`)

// UpdatePosition stores the position reported on couriers/{id}/telemetry.
func (s *Store) UpdatePosition(ctx context.Context, courierID string, p domain.GeoPoint, at time.Time) (bool, error) {
	n, err := positionScript.Run(ctx, s.rdb, []string{CourierKey(courierID), GeoKey},
		strconv.FormatFloat(p.Lon, 'f', -1, 64), strconv.FormatFloat(p.Lat, 'f', -1, 64),
		at.UnixMilli(), courierID, int(courierTTL.Seconds())).Int()
	return n == 1, err
}

// assignedScript applies an accepted offer: the trip becomes the active trip of the courier, which
// leaves the index and loses the lock. A courier that disconnected meanwhile stays OFFLINE, so the
// delivery does not bring it back to the index.
// KEYS: courier hash, geo set, lock. ARGV: courier id, trip id, ttl (s).
var assignedScript = redis.NewScript(`
redis.call('HSET', KEYS[1], 'trip', ARGV[2], 'load', 1)
if redis.call('HGET', KEYS[1], 'status') ~= 'OFFLINE' then
  redis.call('HSET', KEYS[1], 'status', 'BUSY')
end
redis.call('EXPIRE', KEYS[1], ARGV[3])
redis.call('ZREM', KEYS[2], ARGV[1])
if redis.call('GET', KEYS[3]) == ARGV[2] then
  redis.call('DEL', KEYS[3])
end
return 1`)

// MarkAssigned updates the courier after an accepted offer.
func (s *Store) MarkAssigned(ctx context.Context, courierID, tripID string) error {
	return assignedScript.Run(ctx, s.rdb, []string{CourierKey(courierID), GeoKey, LockKey(courierID)},
		courierID, tripID, int(courierTTL.Seconds())).Err()
}

// releaseCourierScript frees the courier only if the trip is still its active trip (compare and
// release): a repeated delivery finds no trip and a late one finds another trip, and both change
// nothing. BUSY becomes ONLINE; an ONLINE courier re-enters the index at its last known position;
// an OFFLINE courier stays OFFLINE.
// KEYS: courier hash, geo set. ARGV: courier id, trip id, ttl (s).
var releaseCourierScript = redis.NewScript(`
if redis.call('HGET', KEYS[1], 'trip') ~= ARGV[2] then
  return 0
end
redis.call('HDEL', KEYS[1], 'trip')
redis.call('HSET', KEYS[1], 'load', 0)
redis.call('EXPIRE', KEYS[1], ARGV[3])
local state = redis.call('HMGET', KEYS[1], 'status', 'lon', 'lat')
if state[1] == 'BUSY' then
  redis.call('HSET', KEYS[1], 'status', 'ONLINE')
end
if (state[1] == 'BUSY' or state[1] == 'ONLINE') and state[2] and state[3] then
  redis.call('GEOADD', KEYS[2], state[2], state[3], ARGV[1])
end
return 1`)

// ReleaseCourier frees the courier after the delivery of tripID.
func (s *Store) ReleaseCourier(ctx context.Context, courierID, tripID string) error {
	return releaseCourierScript.Run(ctx, s.rdb, []string{CourierKey(courierID), GeoKey},
		courierID, tripID, int(courierTTL.Seconds())).Err()
}
