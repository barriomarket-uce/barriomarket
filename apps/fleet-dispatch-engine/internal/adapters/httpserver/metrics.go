package httpserver

import (
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// AssignmentBuckets cover OBJ-01 (p99 < 1 s) with resolution around the target.
var AssignmentBuckets = []float64{0.01, 0.025, 0.05, 0.075, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.75, 1, 1.5, 2.5}

// DispatchMetrics implements ports.DispatchMetrics with Prometheus.
type DispatchMetrics struct {
	assignment prometheus.Histogram
	offers     *prometheus.CounterVec
	failed     prometheus.Counter
	duplicates prometheus.Counter
}

var _ ports.DispatchMetrics = (*DispatchMetrics)(nil)

// NewDispatchMetrics registers the HU-01 metrics.
func NewDispatchMetrics(reg prometheus.Registerer) *DispatchMetrics {
	f := promauto.With(reg)
	m := &DispatchMetrics{
		assignment: f.NewHistogram(prometheus.HistogramOpts{
			Name:    "dispatch_assignment_seconds",
			Help:    "Time from the order-ready-topic record timestamp to the broker ack of the first MQTT offer (OBJ-01: p99 < 1 s).",
			Buckets: AssignmentBuckets,
		}),
		offers: f.NewCounterVec(prometheus.CounterOpts{
			Name: "dispatch_offers_total",
			Help: "Offers by outcome (accepted, rejected, expired).",
		}, []string{"outcome"}),
		failed: f.NewCounter(prometheus.CounterOpts{
			Name: "dispatch_trips_failed_total",
			Help: "Trips that ended in FAILED_NO_COURIER.",
		}),
		duplicates: f.NewCounter(prometheus.CounterOpts{
			Name: "dispatch_duplicate_events_total",
			Help: "OrderReadyForPickup events ignored because the order already has a trip.",
		}),
	}
	for _, o := range []domain.OfferOutcome{domain.OfferAccepted, domain.OfferRejected, domain.OfferExpired} {
		m.offers.WithLabelValues(label(o))
	}
	return m
}

func label(o domain.OfferOutcome) string {
	switch o {
	case domain.OfferAccepted:
		return "accepted"
	case domain.OfferRejected:
		return "rejected"
	case domain.OfferExpired:
		return "expired"
	default:
		return "other"
	}
}

// ObserveAssignment records one first offer.
func (m *DispatchMetrics) ObserveAssignment(d time.Duration) { m.assignment.Observe(d.Seconds()) }

// OfferOutcome counts an offer outcome.
func (m *DispatchMetrics) OfferOutcome(o domain.OfferOutcome) {
	m.offers.WithLabelValues(label(o)).Inc()
}

// TripFailed counts a failed trip.
func (m *DispatchMetrics) TripFailed() { m.failed.Inc() }

// DuplicateEvent counts an ignored duplicate.
func (m *DispatchMetrics) DuplicateEvent() { m.duplicates.Inc() }
