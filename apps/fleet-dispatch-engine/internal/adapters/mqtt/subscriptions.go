package mqtt

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/mqtt/schema"
	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
)

var errInvalidPayload = errors.New("invalid payload")

// StatusPayload is couriers/{courierId}/status.
type StatusPayload struct {
	Availability string `json:"availability"`
	Ts           int64  `json:"ts,omitempty"`
}

// TelemetryPayload is couriers/{courierId}/telemetry.
type TelemetryPayload struct {
	Lat     float64  `json:"lat"`
	Lon     float64  `json:"lon"`
	Ts      int64    `json:"ts"`
	Speed   *float64 `json:"speed,omitempty"`
	Heading *float64 `json:"heading,omitempty"`
	Battery *int     `json:"battery,omitempty"`
}

// OfferResponsePayload is couriers/{courierId}/offer-responses.
type OfferResponsePayload struct {
	TripID   string `json:"tripId"`
	Accepted bool   `json:"accepted"`
}

// TripEventPayload is couriers/{courierId}/trip-events.
type TripEventPayload struct {
	TripID string `json:"tripId"`
	Event  string `json:"event"`
	Ts     int64  `json:"ts,omitempty"`
}

// decode validates the payload against its JSON Schema and unmarshals it.
func (c *Client) decode(name schema.Name, payload []byte, v any) error {
	if err := c.validator.Validate(name, payload); err != nil {
		return fmt.Errorf("%w: %v", errInvalidPayload, err)
	}
	if err := json.Unmarshal(payload, v); err != nil {
		return fmt.Errorf("%w: %v", errInvalidPayload, err)
	}
	return nil
}

func (c *Client) handleStatus(ctx context.Context, j job) error {
	var p StatusPayload
	if err := c.decode(schema.Status, j.payload, &p); err != nil {
		return err
	}
	a, err := domain.ParseAvailability(p.Availability)
	if err != nil {
		return fmt.Errorf("%w: %v", errInvalidPayload, err)
	}
	return c.handlers.Presence.UpdateAvailability(ctx, j.courierID, a)
}

func (c *Client) handleTelemetry(ctx context.Context, j job) error {
	var p TelemetryPayload
	if err := c.decode(schema.Telemetry, j.payload, &p); err != nil {
		return err
	}
	return c.handlers.Presence.UpdatePosition(ctx, j.courierID, domain.GeoPoint{Lat: p.Lat, Lon: p.Lon})
}

func (c *Client) handleOfferResponse(ctx context.Context, j job) error {
	var p OfferResponsePayload
	if err := c.decode(schema.OfferResponse, j.payload, &p); err != nil {
		return err
	}
	// The courier id comes from the topic, never from the payload.
	return c.handlers.Responses.HandleOfferResponse(ctx, j.courierID, p.TripID, p.Accepted)
}

func (c *Client) handleTripEvent(ctx context.Context, j job) error {
	var p TripEventPayload
	if err := c.decode(schema.TripEvent, j.payload, &p); err != nil {
		return err
	}
	event, err := domain.ParseTripEvent(p.Event)
	if err != nil {
		return fmt.Errorf("%w: %v", errInvalidPayload, err)
	}
	// The courier id comes from the topic. The device time (ts) is not used.
	return c.handlers.TripEvents.HandleTripEvent(ctx, j.courierID, p.TripID, event)
}
