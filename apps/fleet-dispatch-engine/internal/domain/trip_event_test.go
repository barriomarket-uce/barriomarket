package domain

import (
	"errors"
	"testing"
	"time"
)

func TestParseTripEvent(t *testing.T) {
	for _, s := range []string{"PICKED_UP", "DELIVERED"} {
		if e, err := ParseTripEvent(s); err != nil || string(e) != s {
			t.Errorf("%s: %q %v", s, e, err)
		}
	}
	if _, err := ParseTripEvent("RETURNED"); !errors.Is(err, ErrInvalidTripEvent) {
		t.Errorf("got %v", err)
	}
}

// tripIn returns a trip of courier c1 in the given status.
func tripIn(t *testing.T, status TripStatus) *Trip {
	t.Helper()
	trip := newTrip(t)
	trip.Status, trip.Version = status, 7
	if status != TripSearching && status != TripFailedNoCourier {
		trip.CourierID = "c1"
	}
	return trip
}

func TestStartAndCompleteByStatus(t *testing.T) {
	cases := []struct {
		status          TripStatus
		start, complete error // nil: applied
	}{
		{TripSearching, ErrNotAssignedCourier, ErrNotAssignedCourier},
		{TripProposed, ErrTripEventTooEarly, ErrTripEventTooEarly},
		{TripAssigned, nil, ErrTripEventTooEarly},
		{TripInTransit, ErrTripEventAlreadyApplied, nil},
		{TripDelivered, ErrTripEventAlreadyApplied, ErrTripEventAlreadyApplied},
		{TripFailedNoCourier, ErrNotAssignedCourier, ErrNotAssignedCourier},
		{TripCancelled, ErrInvalidTransition, ErrInvalidTransition},
	}
	at := t0.Add(time.Minute)
	for _, c := range cases {
		for name, step := range map[string]struct {
			apply func(*Trip, string, time.Time) error
			want  error
			next  TripStatus
		}{
			"start":    {(*Trip).Start, c.start, TripInTransit},
			"complete": {(*Trip).Complete, c.complete, TripDelivered},
		} {
			trip := tripIn(t, c.status)
			if err := step.apply(trip, "c1", at); !errors.Is(err, step.want) {
				t.Errorf("%s from %s: got %v, want %v", name, c.status, err, step.want)
			}
			if step.want != nil {
				if trip.Status != c.status || trip.Version != 7 {
					t.Errorf("%s from %s changed the trip: %+v", name, c.status, trip)
				}
			} else if trip.Status != step.next || trip.Version != 8 || !trip.UpdatedAt.Equal(at) || trip.CourierID != "c1" {
				t.Errorf("%s from %s: %+v", name, c.status, trip)
			}
			// Another courier never moves the trip.
			other := tripIn(t, c.status)
			if err := step.apply(other, "c2", at); !errors.Is(err, ErrNotAssignedCourier) || other.Status != c.status {
				t.Errorf("%s from %s by another courier: %v", name, c.status, err)
			}
		}
	}
}

func TestTripInTransitCannotBeCancelled(t *testing.T) {
	for _, s := range []TripStatus{TripInTransit, TripDelivered} {
		if err := tripIn(t, s).Cancel(t0); !errors.Is(err, ErrInvalidTransition) {
			t.Errorf("%s: got %v", s, err)
		}
	}
}

func TestTripLifecycleEvents(t *testing.T) {
	trip := tripIn(t, TripInTransit)
	for _, e := range []Event{NewTripStarted("e1", trip, t0), NewTripCompleted("e1", trip, t0)} {
		if e.AggregateID() != trip.ID || e.Tenant() != trip.TenantID || e.ID() != "e1" || !e.OccurredOn().Equal(t0) {
			t.Errorf("%s: %+v", e.EventName(), e)
		}
	}
	if NewTripStarted("e", trip, t0).EventName() != "TripStarted" || NewTripCompleted("e", trip, t0).EventName() != "TripCompleted" {
		t.Error("event names")
	}
}
