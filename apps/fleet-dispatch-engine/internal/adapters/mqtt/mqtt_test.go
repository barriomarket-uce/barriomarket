package mqtt

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/mqtt/schema"
	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

func TestParseTopic(t *testing.T) {
	cases := []struct {
		topic, courier, kind string
		ok                   bool
	}{
		{"couriers/c-17/status", "c-17", "status", true},
		{"couriers/c-17/offer-responses", "c-17", "offer-responses", true},
		{"couriers//status", "", "", false},
		{"riders/c-17/status", "", "", false},
		{"couriers/c-17/status/extra", "", "", false},
	}
	for _, c := range cases {
		courier, kind, ok := parseTopic(c.topic)
		if ok != c.ok || courier != c.courier || kind != c.kind {
			t.Errorf("parseTopic(%q) = %q %q %v", c.topic, courier, kind, ok)
		}
	}
	if OffersTopic("c-1") != "couriers/c-1/offers" {
		t.Fatal(OffersTopic("c-1"))
	}
}

// TestOfferPayloadMatchesContract checks that the published offer is valid for its JSON Schema.
func TestOfferPayloadMatchesContract(t *testing.T) {
	v, err := schema.NewValidator()
	if err != nil {
		t.Fatal(err)
	}
	payload, err := json.Marshal(NewOfferPayload(ports.OfferMessage{
		TripID:     "0b6a3f5e-8f0c-4c39-9f4e-3c1a2b9d7e10",
		OrderID:    "6f1d0c1e-1111-4222-8333-944455556666",
		Pickup:     domain.GeoPoint{Lat: -0.1807, Lon: -78.4678},
		Dropoff:    domain.GeoPoint{Lat: -0.19, Lon: -78.49},
		DistanceKm: 0.42,
		ExpiresAt:  time.Date(2026, 12, 10, 12, 0, 20, 0, time.UTC),
	}))
	if err != nil {
		t.Fatal(err)
	}
	if err := v.Validate(schema.Offer, payload); err != nil {
		t.Fatalf("offer payload breaks the contract: %v\n%s", err, payload)
	}
}
