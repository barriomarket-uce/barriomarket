// Package redisstore keeps the state of live tracking in Redis:
//
//	tracking:courier:{courierId}  HASH tripId, orderId, startedAt, lastTs, position (24 h). When the
//	                              trip ends only startedAt stays, to reject older trips
//	tracking:finished:{tripId}    STRING mark of a finished trip (48 h)
//	tracking:ticket:{sha256}      STRING (JSON) with the trip of a ticket (30 s)
//	tracking:events               Pub/Sub channel with the positions and the ends of every trip
//
// Everything that touches several keys, or reads before writing, runs in a Lua script. The scripts
// publish too, so the order of the messages is the order of the changes.
package redisstore

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

const (
	// EventsChannel carries what every replica must know.
	EventsChannel = "tracking:events"

	// courierTTL is longer than any delivery. If a trip outlives it, the next ticket restores it.
	courierTTL = 24 * time.Hour
	// finishedTTL is longer than courierTTL, so a finished trip cannot come back while its courier is
	// remembered.
	finishedTTL = 48 * time.Hour
)

// CourierKey is the hash with the trip and the last position of a courier.
func CourierKey(courierID string) string { return "tracking:courier:" + courierID }

// FinishedKey marks a finished trip.
func FinishedKey(tripID string) string { return "tracking:finished:" + tripID }

func ticketKey(t domain.Ticket) string { return "tracking:ticket:" + t.Hash() }

// startScript: KEYS courier, finished; ARGV tripId, orderId, startedAt, ttl.
var startScript = redis.NewScript(`
if redis.call('EXISTS', KEYS[2]) == 1 then return 'finished' end
local current = redis.call('HMGET', KEYS[1], 'tripId', 'startedAt')
if current[1] == ARGV[1] then
  if tonumber(ARGV[3]) > tonumber(current[2]) then redis.call('HSET', KEYS[1], 'startedAt', ARGV[3]) end
  return 'repeated'
end
if current[2] and tonumber(current[2]) >= tonumber(ARGV[3]) then return 'outdated' end
redis.call('DEL', KEYS[1])
redis.call('HSET', KEYS[1], 'tripId', ARGV[1], 'orderId', ARGV[2], 'startedAt', ARGV[3])
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return 'applied'
`)

// completeScript: KEYS courier, finished; ARGV tripId, orderId, ttl of the mark, channel.
var completeScript = redis.NewScript(`
if redis.call('HGET', KEYS[1], 'tripId') == ARGV[1] then
  redis.call('HDEL', KEYS[1], 'tripId', 'orderId', 'lastTs', 'position')
end
if not redis.call('SET', KEYS[2], '1', 'PX', ARGV[3], 'NX') then return 'repeated' end
redis.call('PUBLISH', ARGV[4], cjson.encode({type = 'ended', tripId = ARGV[1], orderId = ARGV[2]}))
return 'applied'
`)

// recordScript: KEYS courier; ARGV ts, position (JSON), channel. The position is inserted as text, so
// cjson does not round its numbers. Returns the outcome and, when recorded, the trip.
var recordScript = redis.NewScript(`
local current = redis.call('HMGET', KEYS[1], 'tripId', 'lastTs')
if not current[1] then return {'no_trip', ''} end
if current[2] and tonumber(ARGV[1]) <= tonumber(current[2]) then return {'stale', ''} end
redis.call('HSET', KEYS[1], 'lastTs', ARGV[1], 'position', ARGV[2])
redis.call('PUBLISH', ARGV[3],
  '{"type":"position","tripId":' .. cjson.encode(current[1]) .. ',"position":' .. ARGV[2] .. '}')
return {'recorded', current[1]}
`)

// snapshotScript: KEYS courier, finished; ARGV tripId, startedAt. Returns the state and the position.
var snapshotScript = redis.NewScript(`
if redis.call('EXISTS', KEYS[2]) == 1 then return {'ended', ''} end
local current = redis.call('HMGET', KEYS[1], 'tripId', 'startedAt', 'position')
if current[1] == ARGV[1] then return {'active', current[3] or ''} end
if current[2] and tonumber(current[2]) >= tonumber(ARGV[2]) then return {'ended', ''} end
return {'unknown', ''}
`)

// Store implements ports.TripStore and ports.TicketStore.
type Store struct{ rdb *redis.Client }

var (
	_ ports.TripStore   = (*Store)(nil)
	_ ports.TicketStore = (*Store)(nil)
)

// New wraps a Redis client.
func New(rdb *redis.Client) *Store { return &Store{rdb: rdb} }

// NewClient creates a Redis client for addr (host:port) with short timeouts: a position that waits is
// worth less than the next one.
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

// position is the stored and published form of a position.
type position struct {
	Lat     float64  `json:"lat"`
	Lon     float64  `json:"lon"`
	Ts      int64    `json:"ts"`
	Speed   *float64 `json:"speed,omitempty"`
	Heading *float64 `json:"heading,omitempty"`
}

func (p position) toDomain() domain.Position { return domain.Position(p) }

// StartTrip implements ports.TripStore.
func (s *Store) StartTrip(ctx context.Context, trip domain.Trip) (ports.TripOutcome, error) {
	out, err := startScript.Run(ctx, s.rdb, tripKeys(trip),
		trip.TripID, trip.OrderID, trip.StartedAt.UnixMilli(), courierTTL.Milliseconds()).Text()
	if err != nil {
		return "", fmt.Errorf("start trip: %w", err)
	}
	return ports.TripOutcome(out), nil
}

// CompleteTrip implements ports.TripStore.
func (s *Store) CompleteTrip(ctx context.Context, trip domain.Trip) (ports.TripOutcome, error) {
	out, err := completeScript.Run(ctx, s.rdb, tripKeys(trip),
		trip.TripID, trip.OrderID, finishedTTL.Milliseconds(), EventsChannel).Text()
	if err != nil {
		return "", fmt.Errorf("complete trip: %w", err)
	}
	return ports.TripOutcome(out), nil
}

// RecordPosition implements ports.TripStore.
func (s *Store) RecordPosition(ctx context.Context, courierID string, p domain.Position) (ports.RecordResult, error) {
	body, err := json.Marshal(position(p))
	if err != nil {
		return ports.RecordResult{}, fmt.Errorf("record position: %w", err)
	}
	out, err := recordScript.Run(ctx, s.rdb, []string{CourierKey(courierID)}, p.Ts, body, EventsChannel).StringSlice()
	if err != nil {
		return ports.RecordResult{}, fmt.Errorf("record position: %w", err)
	}
	if len(out) != 2 {
		return ports.RecordResult{}, fmt.Errorf("record position: unexpected answer of %d values", len(out))
	}
	return ports.RecordResult{Outcome: ports.RecordOutcome(out[0]), TripID: out[1]}, nil
}

// Snapshot implements ports.TripStore.
func (s *Store) Snapshot(ctx context.Context, trip domain.Trip) (ports.TripSnapshot, error) {
	out, err := snapshotScript.Run(ctx, s.rdb, tripKeys(trip), trip.TripID, trip.StartedAt.UnixMilli()).StringSlice()
	if err != nil {
		return ports.TripSnapshot{}, fmt.Errorf("snapshot: %w", err)
	}
	if len(out) != 2 {
		return ports.TripSnapshot{}, fmt.Errorf("snapshot: unexpected answer of %d values", len(out))
	}
	switch out[0] {
	case "ended":
		return ports.TripSnapshot{State: ports.TripEnded}, nil
	case "unknown":
		return ports.TripSnapshot{State: ports.TripUnknown}, nil
	}
	if out[1] == "" {
		return ports.TripSnapshot{State: ports.TripActive}, nil
	}
	var p position
	if err := json.Unmarshal([]byte(out[1]), &p); err != nil {
		return ports.TripSnapshot{}, fmt.Errorf("snapshot: %w", err)
	}
	last := p.toDomain()
	return ports.TripSnapshot{State: ports.TripActive, Position: &last}, nil
}

func tripKeys(trip domain.Trip) []string {
	return []string{CourierKey(trip.CourierID), FinishedKey(trip.TripID)}
}

// ticketTrip is the stored form of the trip of a ticket.
type ticketTrip struct {
	TripID    string `json:"tripId"`
	OrderID   string `json:"orderId"`
	CourierID string `json:"courierId"`
	StartedAt int64  `json:"startedAt"`
}

// SaveTicket implements ports.TicketStore.
func (s *Store) SaveTicket(ctx context.Context, ticket domain.Ticket, trip domain.Trip, ttl time.Duration) error {
	body, err := json.Marshal(ticketTrip{trip.TripID, trip.OrderID, trip.CourierID, trip.StartedAt.UnixMilli()})
	if err != nil {
		return fmt.Errorf("save ticket: %w", err)
	}
	if err := s.rdb.Set(ctx, ticketKey(ticket), body, ttl).Err(); err != nil {
		return fmt.Errorf("save ticket: %w", err)
	}
	return nil
}

// ConsumeTicket implements ports.TicketStore. GETDEL reads and deletes in one step, so only one of
// several simultaneous uses gets the trip.
func (s *Store) ConsumeTicket(ctx context.Context, ticket domain.Ticket) (domain.Trip, error) {
	body, err := s.rdb.GetDel(ctx, ticketKey(ticket)).Bytes()
	if errors.Is(err, redis.Nil) {
		return domain.Trip{}, ports.ErrTicketInvalid
	}
	if err != nil {
		return domain.Trip{}, fmt.Errorf("consume ticket: %w", err)
	}
	var t ticketTrip
	if err := json.Unmarshal(body, &t); err != nil {
		return domain.Trip{}, fmt.Errorf("consume ticket: %w", err)
	}
	return domain.Trip{TripID: t.TripID, OrderID: t.OrderID, CourierID: t.CourierID,
		StartedAt: time.UnixMilli(t.StartedAt).UTC()}, nil
}
