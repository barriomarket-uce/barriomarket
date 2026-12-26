package httpserver

import (
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"

	"github.com/barriomarket/tracking-service/internal/ports"
)

// LatencyBuckets, in milliseconds, have more resolution around the target of HU-02 (p95 < 300 ms).
var LatencyBuckets = []float64{10, 25, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 2000, 5000}

// Metrics implements ports.Metrics with Prometheus.
type Metrics struct {
	latency     prometheus.Histogram
	skew        prometheus.Counter
	connections prometheus.Gauge
	tickets     *prometheus.CounterVec
	positions   *prometheus.CounterVec
	history     *prometheus.CounterVec
	tracks      *prometheus.CounterVec
	dependency  *prometheus.GaugeVec
}

var _ ports.Metrics = (*Metrics)(nil)

// NewMetrics registers the metrics of live tracking.
func NewMetrics(reg prometheus.Registerer) *Metrics {
	f := promauto.With(reg)
	m := &Metrics{
		latency: f.NewHistogram(prometheus.HistogramOpts{
			Name:    "tracking_e2e_latency_ms",
			Help:    "Milliseconds from the time of the device to the write on the WebSocket, for live positions (HU-02: p95 < 300 ms).",
			Buckets: LatencyBuckets,
		}),
		skew: f.NewCounter(prometheus.CounterOpts{
			Name: "tracking_clock_skew_total",
			Help: "Live positions delivered with a negative latency (the clock of the device is ahead); not in the histogram.",
		}),
		connections: f.NewGauge(prometheus.GaugeOpts{
			Name: "tracking_ws_connections",
			Help: "WebSocket connections open or opening.",
		}),
		tickets: f.NewCounterVec(prometheus.CounterOpts{
			Name: "tracking_tickets_total",
			Help: "Ticket requests (issued, forbidden, not_found, not_trackable, unavailable) and uses (used, rejected).",
		}, []string{"result"}),
		positions: f.NewCounterVec(prometheus.CounterOpts{
			Name: "tracking_positions_total",
			Help: "Positions received: recorded, or dropped by reason (no_trip, stale, future, invalid, overflow, error).",
		}, []string{"result"}),
		history: f.NewCounterVec(prometheus.CounterOpts{
			Name: "tracking_history_points_total",
			Help: "Points of the history: saved, or dropped by reason (queue_full, retries_exhausted, rejected, duplicate, shutdown).",
		}, []string{"result"}),
		tracks: f.NewCounterVec(prometheus.CounterOpts{
			Name: "tracking_track_requests_total",
			Help: "Requests for the route of an order (served, forbidden, not_found, not_trackable, unavailable).",
		}, []string{"result"}),
		dependency: f.NewGaugeVec(prometheus.GaugeOpts{
			Name: "tracking_dependency_up",
			Help: "1 while the dependency works: live_feed (Redis Pub/Sub subscription), mqtt (subscription), kafka (brokers), history (DynamoDB).",
		}, []string{"dependency"}),
	}
	for _, r := range []ports.TicketResult{ports.TicketIssued, ports.TicketForbidden, ports.TicketNotFound,
		ports.TicketNotTrackable, ports.TicketUnavailable, ports.TicketUsed, ports.TicketRejected} {
		m.tickets.WithLabelValues(string(r))
	}
	for _, o := range []ports.RecordOutcome{ports.PositionRecorded, ports.PositionNoTrip, ports.PositionStale,
		ports.PositionFuture, ports.PositionInvalid, ports.PositionOverflow, ports.PositionError} {
		m.positions.WithLabelValues(string(o))
	}
	for _, r := range []ports.HistoryResult{ports.HistorySaved, ports.HistoryQueueFull, ports.HistoryExhausted,
		ports.HistoryRejected, ports.HistoryDuplicate, ports.HistoryShutdown} {
		m.history.WithLabelValues(string(r))
	}
	for _, r := range []ports.TrackResult{ports.TrackServed, ports.TrackForbidden, ports.TrackNotFound,
		ports.TrackNotTrackable, ports.TrackUnavailable} {
		m.tracks.WithLabelValues(string(r))
	}
	m.Dependency("live_feed")
	return m
}

// Dependency returns the state gauge of a dependency, 0 until it works.
func (m *Metrics) Dependency(name string) prometheus.Gauge { return m.dependency.WithLabelValues(name) }

// Position implements ports.Metrics.
func (m *Metrics) Position(o ports.RecordOutcome) { m.positions.WithLabelValues(string(o)).Inc() }

// Ticket implements ports.Metrics.
func (m *Metrics) Ticket(r ports.TicketResult) { m.tickets.WithLabelValues(string(r)).Inc() }

// History implements ports.Metrics.
func (m *Metrics) History(r ports.HistoryResult, points int) {
	m.history.WithLabelValues(string(r)).Add(float64(points))
}

// Track implements ports.Metrics.
func (m *Metrics) Track(r ports.TrackResult) { m.tracks.WithLabelValues(string(r)).Inc() }

// Connections implements ports.Metrics.
func (m *Metrics) Connections(active int) { m.connections.Set(float64(active)) }

// Delivered implements ports.Metrics.
func (m *Metrics) Delivered(latency time.Duration) {
	if latency < 0 {
		m.skew.Inc()
		return
	}
	m.latency.Observe(float64(latency.Milliseconds()))
}

// FeedUp implements ports.Metrics.
func (m *Metrics) FeedUp(up bool) {
	value := 0.0
	if up {
		value = 1
	}
	m.Dependency("live_feed").Set(value)
}
