package mqtt

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/eclipse/paho.golang/paho"

	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// Point is a WGS84 position in an offer.
type Point struct {
	Lat float64 `json:"lat"`
	Lon float64 `json:"lon"`
}

// OfferPayload is couriers/{courierId}/offers (offer.schema.json).
type OfferPayload struct {
	TripID     string  `json:"tripId"`
	OrderID    string  `json:"orderId"`
	Pickup     Point   `json:"pickup"`
	Dropoff    Point   `json:"dropoff"`
	DistanceKm float64 `json:"distanceKm"`
	Fee        string  `json:"fee,omitempty"`
	ExpiresAt  string  `json:"expiresAt"`
}

// NewOfferPayload maps an offer to its MQTT payload.
func NewOfferPayload(o ports.OfferMessage) OfferPayload {
	return OfferPayload{
		TripID:     o.TripID,
		OrderID:    o.OrderID,
		Pickup:     Point{Lat: o.Pickup.Lat, Lon: o.Pickup.Lon},
		Dropoff:    Point{Lat: o.Dropoff.Lat, Lon: o.Dropoff.Lon},
		DistanceKm: o.DistanceKm,
		ExpiresAt:  o.ExpiresAt.UTC().Format(time.RFC3339Nano),
	}
}

var _ ports.OfferNotifier = (*Client)(nil)

// Offer publishes the offer with QoS 1 and returns when the broker acknowledged it (PUBACK).
func (c *Client) Offer(ctx context.Context, courierID string, offer ports.OfferMessage) error {
	payload, err := json.Marshal(NewOfferPayload(offer))
	if err != nil {
		return fmt.Errorf("encode offer: %w", err)
	}
	cm := c.manager()
	if cm == nil {
		return errNotStarted
	}
	if _, err := cm.Publish(ctx, &paho.Publish{
		QoS:     1,
		Topic:   OffersTopic(courierID),
		Payload: payload,
	}); err != nil {
		return fmt.Errorf("publish offer to %s: %w", courierID, err)
	}
	return nil
}
