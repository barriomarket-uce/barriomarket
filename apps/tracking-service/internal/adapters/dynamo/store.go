// Package dynamo keeps the route of each trip in the DynamoDB table bm-tracking-history: partition key
// tripId, sort key ts (epoch milliseconds) and the TTL attribute expiresAt (epoch seconds). The table
// belongs to the persistent Terraform stack and is never created here.
//
// It is the only package that uses the AWS SDK. The credentials come from its standard chain: the node role
// (LabRole) through IMDS in the cluster, environment variables in development (ADR-013).
package dynamo

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"strconv"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awshttp "github.com/aws/aws-sdk-go-v2/aws/transport/http"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/aws/smithy-go"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

const (
	dialTimeout = time.Second
	// readTimeout is the budget of a whole page, however many requests it takes; readAttemptTimeout, of
	// one request.
	readTimeout        = 3 * time.Second
	readAttemptTimeout = time.Second
	readAttempts       = 2

	probeInterval = 15 * time.Second
	// probeKey is not the id of any trip.
	probeKey = "probe"
)

// Config locates the table.
type Config struct {
	Table  string
	Region string
	// Endpoint replaces the one of AWS; only for DynamoDB Local.
	Endpoint string
}

// Store implements ports.HistoryStore.
type Store struct {
	table    string
	client   *dynamodb.Client
	log      *slog.Logger
	duration *prometheus.HistogramVec
	health   health
}

var _ ports.HistoryStore = (*Store)(nil)

// New prepares the client without connecting: the service starts with DynamoDB down. up tells whether the
// table can be used.
func New(ctx context.Context, cfg Config, reg prometheus.Registerer, up prometheus.Gauge, log *slog.Logger) (*Store, error) {
	httpClient := awshttp.NewBuildableClient().WithDialerOptions(func(d *net.Dialer) { d.Timeout = dialTimeout })
	awsCfg, err := awsconfig.LoadDefaultConfig(ctx, awsconfig.WithRegion(cfg.Region), awsconfig.WithHTTPClient(httpClient))
	if err != nil {
		return nil, fmt.Errorf("aws configuration: %w", err)
	}
	s := &Store{
		table: cfg.Table, log: log, health: health{up: up},
		client: dynamodb.NewFromConfig(awsCfg, func(o *dynamodb.Options) {
			// The writes are repeated by the application, the reads by this package.
			o.Retryer = aws.NopRetryer{}
			if cfg.Endpoint != "" {
				o.BaseEndpoint = aws.String(cfg.Endpoint)
			}
		}),
		duration: promauto.With(reg).NewHistogramVec(prometheus.HistogramOpts{
			Name:    "tracking_history_seconds",
			Help:    "Requests to DynamoDB by operation (write, read) and result (ok, error). A read is a whole page.",
			Buckets: []float64{0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 3},
		}, []string{"operation", "result"}),
	}
	for _, operation := range []string{"write", "read"} {
		for _, result := range []string{"ok", "error"} {
			s.duration.WithLabelValues(operation, result)
		}
	}
	return s, nil
}

func (s *Store) observe(operation string, start time.Time, err error) {
	result := "ok"
	if err != nil {
		result = "error"
	}
	s.duration.WithLabelValues(operation, result).Observe(time.Since(start).Seconds())
}

// Save implements ports.HistoryStore.
func (s *Store) Save(ctx context.Context, points []domain.TrackPoint) ([]domain.TrackPoint, error) {
	requests := make([]types.WriteRequest, len(points))
	for i, p := range points {
		requests[i] = types.WriteRequest{PutRequest: &types.PutRequest{Item: item(p)}}
	}
	start := time.Now()
	out, err := s.client.BatchWriteItem(ctx, &dynamodb.BatchWriteItemInput{
		RequestItems: map[string][]types.WriteRequest{s.table: requests},
	})
	s.observe("write", start, err)
	err = classify(err)
	s.health.write(err)
	if err != nil {
		return nil, fmt.Errorf("save the route: %w", err)
	}
	var unprocessed []domain.TrackPoint
	for _, r := range out.UnprocessedItems[s.table] {
		if r.PutRequest == nil {
			continue
		}
		key, err := pointKey(r.PutRequest.Item)
		if err != nil {
			return nil, fmt.Errorf("save the route: %w", err)
		}
		for _, p := range points {
			if p.SameKey(key) {
				unprocessed = append(unprocessed, p)
			}
		}
	}
	return unprocessed, nil
}

// Points implements ports.HistoryStore. DynamoDB may take days to delete an expired item, so the query
// leaves them out. The filter runs after a page is read: a page may come short, or empty, with more items
// behind it, and only the absence of LastEvaluatedKey marks the end.
func (s *Store) Points(ctx context.Context, tripID string, after int64, limit int, now time.Time) ([]domain.Position, error) {
	ctx, cancel := context.WithTimeout(ctx, readTimeout)
	defer cancel()
	start := time.Now()
	points, err := s.points(ctx, tripID, after, limit, now)
	s.observe("read", start, err)
	if err != nil {
		return nil, fmt.Errorf("read the route: %w", err)
	}
	return points, nil
}

func (s *Store) points(ctx context.Context, tripID string, after int64, limit int, now time.Time) ([]domain.Position, error) {
	input := s.query(tripID, after, now)
	// Enough when nothing is filtered out. The next requests, if any, read as much as DynamoDB allows.
	input.Limit = aws.Int32(int32(limit))
	points := make([]domain.Position, 0, min(limit, domain.HistoryBatch))
	for {
		out, err := s.read(ctx, input)
		if err != nil {
			return nil, err
		}
		for _, it := range out.Items {
			p, err := position(it)
			if err != nil {
				return nil, err
			}
			if points = append(points, p); len(points) == limit {
				return points, nil
			}
		}
		if len(out.LastEvaluatedKey) == 0 {
			return points, nil
		}
		input.ExclusiveStartKey, input.Limit = out.LastEvaluatedKey, nil
	}
}

func (s *Store) query(tripID string, after int64, now time.Time) *dynamodb.QueryInput {
	return &dynamodb.QueryInput{
		TableName:              aws.String(s.table),
		KeyConditionExpression: aws.String("#tripId = :tripId AND #ts > :after"),
		FilterExpression:       aws.String("#expiresAt > :now"),
		ProjectionExpression:   aws.String("#ts, #lat, #lon, #speed, #heading"),
		ExpressionAttributeNames: map[string]string{"#tripId": "tripId", "#ts": "ts", "#expiresAt": "expiresAt",
			"#lat": "lat", "#lon": "lon", "#speed": "speed", "#heading": "heading"},
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":tripId": &types.AttributeValueMemberS{Value: tripID}, ":after": integer(after), ":now": integer(now.Unix()),
		},
	}
}

// read sends one query, twice if the first fails for a temporary reason.
func (s *Store) read(ctx context.Context, input *dynamodb.QueryInput) (*dynamodb.QueryOutput, error) {
	for attempt := 1; ; attempt++ {
		actx, cancel := context.WithTimeout(ctx, readAttemptTimeout)
		out, err := s.client.Query(actx, input)
		cancel()
		err = classify(err)
		// A client that left says nothing about DynamoDB.
		if !errors.Is(ctx.Err(), context.Canceled) {
			s.health.read(err)
		}
		if err == nil || attempt == readAttempts || errors.Is(err, ports.ErrHistoryRejected) || ctx.Err() != nil {
			return out, err
		}
	}
}

// Watch reads a trip that does not exist from time to time until ctx ends, so the state of DynamoDB is known
// without traffic too.
func (s *Store) Watch(ctx context.Context) {
	ticker := time.NewTicker(probeInterval)
	defer ticker.Stop()
	failing := false
	for {
		input := s.query(probeKey, 0, time.Now())
		input.Limit = aws.Int32(1)
		_, err := s.read(ctx, input)
		if ctx.Err() != nil {
			return
		}
		if err != nil && !failing {
			s.log.Warn("the history is not available; the live tracking does not depend on it", "error", err)
		} else if err == nil && failing {
			s.log.Info("the history is available again")
		}
		failing = err != nil
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// permanentErrors are the answers of DynamoDB that do not change by asking again. Every other failure is
// temporary: the network, throttling, errors of the service and the credentials. When DynamoDB answers that
// the token expired, the SDK discards it and the next request asks IMDS for another.
var permanentErrors = map[string]bool{
	"AccessDeniedException":                    true,
	"ResourceNotFoundException":                true,
	"ValidationException":                      true,
	"SerializationException":                   true,
	"ItemCollectionSizeLimitExceededException": true,
}

// classify marks the permanent errors with ErrHistoryRejected.
func classify(err error) error {
	var api smithy.APIError
	if errors.As(err, &api) && permanentErrors[api.ErrorCode()] {
		return fmt.Errorf("%w: %w", ports.ErrHistoryRejected, err)
	}
	return err
}

// health is the state behind the gauge. The probe only reads, so it does not hide that the writes are
// rejected.
type health struct {
	up prometheus.Gauge

	mu             sync.Mutex
	writesRejected bool
}

func (h *health) write(err error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.writesRejected = errors.Is(err, ports.ErrHistoryRejected)
	h.set(err == nil)
}

func (h *health) read(err error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.set(err == nil && !h.writesRejected)
}

func (h *health) set(up bool) {
	if up {
		h.up.Set(1)
	} else {
		h.up.Set(0)
	}
}

// ---- Items

func integer(v int64) types.AttributeValue {
	return &types.AttributeValueMemberN{Value: strconv.FormatInt(v, 10)}
}

func decimal(v float64) types.AttributeValue {
	return &types.AttributeValueMemberN{Value: strconv.FormatFloat(v, 'f', -1, 64)}
}

// item has neither the courier nor the battery: the route belongs to the order.
func item(p domain.TrackPoint) map[string]types.AttributeValue {
	it := map[string]types.AttributeValue{
		"tripId": &types.AttributeValueMemberS{Value: p.TripID}, "ts": integer(p.Position.Ts),
		"lat": decimal(p.Position.Lat), "lon": decimal(p.Position.Lon), "expiresAt": integer(p.ExpiresAt.Unix()),
	}
	if p.Position.Speed != nil {
		it["speed"] = decimal(*p.Position.Speed)
	}
	if p.Position.Heading != nil {
		it["heading"] = decimal(*p.Position.Heading)
	}
	return it
}

func number(it map[string]types.AttributeValue, name string) (string, error) {
	n, ok := it[name].(*types.AttributeValueMemberN)
	if !ok {
		return "", fmt.Errorf("item without the number %s", name)
	}
	return n.Value, nil
}

func pointKey(it map[string]types.AttributeValue) (domain.TrackPoint, error) {
	trip, ok := it["tripId"].(*types.AttributeValueMemberS)
	if !ok {
		return domain.TrackPoint{}, errors.New("item without tripId")
	}
	ts, err := timestamp(it)
	return domain.TrackPoint{TripID: trip.Value, Position: domain.Position{Ts: ts}}, err
}

func timestamp(it map[string]types.AttributeValue) (int64, error) {
	n, err := number(it, "ts")
	if err != nil {
		return 0, err
	}
	return strconv.ParseInt(n, 10, 64)
}

func position(it map[string]types.AttributeValue) (domain.Position, error) {
	var p domain.Position
	var err error
	if p.Ts, err = timestamp(it); err != nil {
		return p, err
	}
	for name, set := range map[string]func(float64){
		"lat": func(v float64) { p.Lat = v }, "lon": func(v float64) { p.Lon = v },
		"speed": func(v float64) { p.Speed = &v }, "heading": func(v float64) { p.Heading = &v },
	} {
		if _, ok := it[name]; !ok && (name == "speed" || name == "heading") {
			continue
		}
		n, err := number(it, name)
		if err != nil {
			return p, err
		}
		v, err := strconv.ParseFloat(n, 64)
		if err != nil {
			return p, fmt.Errorf("%s: %w", name, err)
		}
		set(v)
	}
	return p, nil
}
