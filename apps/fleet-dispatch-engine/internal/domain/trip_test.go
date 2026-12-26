package domain

import (
	"errors"
	"testing"
	"time"
)

var (
	t0      = time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	pickup  = GeoPoint{Lat: -0.1807, Lon: -78.4678}
	dropoff = GeoPoint{Lat: -0.19, Lon: -78.49}
)

func newTrip(t *testing.T) *Trip {
	t.Helper()
	trip, err := NewTrip("trip-1", "order-1", "tenant-1", pickup, dropoff, t0)
	if err != nil {
		t.Fatalf("NewTrip: %v", err)
	}
	return trip
}

func TestNewTripStartsSearching(t *testing.T) {
	trip := newTrip(t)
	if trip.Status != TripSearching || trip.Version != 0 {
		t.Fatalf("unexpected trip %+v", trip)
	}
}

func TestNewTripValidates(t *testing.T) {
	if _, err := NewTrip("", "o", "t", pickup, dropoff, t0); !errors.Is(err, ErrInvalidTrip) {
		t.Fatalf("missing id: got %v", err)
	}
	if _, err := NewTrip("id", "o", "t", GeoPoint{Lat: 100}, dropoff, t0); !errors.Is(err, ErrInvalidGeoPoint) {
		t.Fatalf("bad pickup: got %v", err)
	}
	if _, err := NewTrip("id", "o", "t", pickup, GeoPoint{Lon: 200}, t0); !errors.Is(err, ErrInvalidGeoPoint) {
		t.Fatalf("bad dropoff: got %v", err)
	}
}

func TestTransitionTable(t *testing.T) {
	all := []TripStatus{TripSearching, TripProposed, TripAssigned, TripInTransit, TripDelivered, TripFailedNoCourier, TripCancelled}
	allowed := map[[2]TripStatus]bool{
		{TripSearching, TripProposed}:        true,
		{TripSearching, TripFailedNoCourier}: true,
		{TripSearching, TripCancelled}:       true,
		{TripProposed, TripAssigned}:         true,
		{TripProposed, TripSearching}:        true,
		{TripProposed, TripFailedNoCourier}:  true,
		{TripProposed, TripCancelled}:        true,
		{TripAssigned, TripCancelled}:        true,
		{TripAssigned, TripInTransit}:        true,
		{TripInTransit, TripDelivered}:       true,
	}
	for _, from := range all {
		for _, to := range all {
			want := allowed[[2]TripStatus{from, to}]
			if got := from.CanTransitionTo(to); got != want {
				t.Errorf("%s -> %s: got %v, want %v", from, to, got, want)
			}
		}
	}
	for _, s := range all {
		want := s == TripFailedNoCourier || s == TripCancelled || s == TripDelivered
		if s.Terminal() != want {
			t.Errorf("%s.Terminal() = %v", s, s.Terminal())
		}
	}
}

func TestProposeAndAccept(t *testing.T) {
	trip := newTrip(t)
	offer, err := trip.Propose(Candidate{CourierID: "c1", DistanceKm: 0.7}, t0, OfferTTL)
	if err != nil {
		t.Fatalf("Propose: %v", err)
	}
	if trip.Status != TripProposed || trip.CourierID != "c1" || trip.Version != 1 {
		t.Fatalf("unexpected trip after propose %+v", trip)
	}
	if !offer.ExpiresAt.Equal(t0.Add(20*time.Second)) || offer.Outcome != OfferPending || offer.DistanceKm != 0.7 {
		t.Fatalf("unexpected offer %+v", offer)
	}
	if err := trip.Accept("c1", t0.Add(19*time.Second)); err != nil {
		t.Fatalf("Accept: %v", err)
	}
	if trip.Status != TripAssigned || trip.Version != 2 || !trip.OfferExpiresAt.IsZero() {
		t.Fatalf("unexpected trip after accept %+v", trip)
	}
}

func TestProposeRejectsBusyCourier(t *testing.T) {
	trip := newTrip(t)
	if _, err := trip.Propose(Candidate{CourierID: "c1", ActiveLoad: 1}, t0, OfferTTL); !errors.Is(err, ErrCourierAtCapacity) {
		t.Fatalf("got %v", err)
	}
	if trip.Status != TripSearching {
		t.Fatalf("status changed to %s", trip.Status)
	}
}

func TestProposeRequiresPositiveTTL(t *testing.T) {
	trip := newTrip(t)
	if _, err := trip.Propose(Candidate{CourierID: "c1"}, t0, 0); !errors.Is(err, ErrInvalidTrip) {
		t.Fatalf("got %v", err)
	}
}

func TestProposeTwiceFails(t *testing.T) {
	trip := newTrip(t)
	if _, err := trip.Propose(Candidate{CourierID: "c1"}, t0, OfferTTL); err != nil {
		t.Fatal(err)
	}
	if _, err := trip.Propose(Candidate{CourierID: "c2"}, t0, OfferTTL); !errors.Is(err, ErrInvalidTransition) {
		t.Fatalf("got %v", err)
	}
}

func TestAcceptAfterExpiryFails(t *testing.T) {
	trip := newTrip(t)
	if _, err := trip.Propose(Candidate{CourierID: "c1"}, t0, OfferTTL); err != nil {
		t.Fatal(err)
	}
	if !trip.OfferExpired(t0.Add(OfferTTL)) || trip.OfferExpired(t0.Add(OfferTTL-time.Millisecond)) {
		t.Fatal("OfferExpired boundary is wrong")
	}
	if err := trip.Accept("c1", t0.Add(OfferTTL)); !errors.Is(err, ErrOfferExpired) {
		t.Fatalf("got %v", err)
	}
	if trip.Status != TripProposed {
		t.Fatalf("status changed to %s", trip.Status)
	}
}

func TestAcceptByOtherCourierFails(t *testing.T) {
	trip := newTrip(t)
	if _, err := trip.Propose(Candidate{CourierID: "c1"}, t0, OfferTTL); err != nil {
		t.Fatal(err)
	}
	if err := trip.Accept("c2", t0); !errors.Is(err, ErrNotOfferedCourier) {
		t.Fatalf("got %v", err)
	}
}

func TestAcceptWithoutOfferFails(t *testing.T) {
	trip := newTrip(t)
	if err := trip.Accept("c1", t0); !errors.Is(err, ErrInvalidTransition) {
		t.Fatalf("got %v", err)
	}
}

func TestReopenAfterRejection(t *testing.T) {
	trip := newTrip(t)
	if _, err := trip.Propose(Candidate{CourierID: "c1"}, t0, OfferTTL); err != nil {
		t.Fatal(err)
	}
	if err := trip.Reopen("c2", t0); !errors.Is(err, ErrNotOfferedCourier) {
		t.Fatalf("reopen by another courier: got %v", err)
	}
	if err := trip.Reopen("c1", t0.Add(time.Second)); err != nil {
		t.Fatalf("Reopen: %v", err)
	}
	if trip.Status != TripSearching || trip.CourierID != "" || !trip.OfferExpiresAt.IsZero() || trip.Version != 2 {
		t.Fatalf("unexpected trip after reopen %+v", trip)
	}
	if _, err := trip.Propose(Candidate{CourierID: "c2"}, t0.Add(2*time.Second), OfferTTL); err != nil {
		t.Fatalf("second proposal: %v", err)
	}
}

func TestFailNoCourier(t *testing.T) {
	trip := newTrip(t)
	if err := trip.FailNoCourier(t0); err != nil {
		t.Fatal(err)
	}
	if trip.Status != TripFailedNoCourier {
		t.Fatalf("status %s", trip.Status)
	}
	if err := trip.FailNoCourier(t0); !errors.Is(err, ErrInvalidTransition) {
		t.Fatalf("second failure: got %v", err)
	}
	if err := trip.Cancel(t0); !errors.Is(err, ErrInvalidTransition) {
		t.Fatalf("cancel after failure: got %v", err)
	}
}

func TestCancel(t *testing.T) {
	trip := newTrip(t)
	if err := trip.Cancel(t0); err != nil {
		t.Fatal(err)
	}
	if !trip.Status.Terminal() {
		t.Fatal("cancelled trip is not terminal")
	}
}

func TestCancelKeepsTheCourierAndDropsTheOffer(t *testing.T) {
	trip := newTrip(t)
	if _, err := trip.Propose(Candidate{CourierID: "c1"}, t0, OfferTTL); err != nil {
		t.Fatal(err)
	}
	if err := trip.Cancel(t0); err != nil {
		t.Fatal(err)
	}
	if trip.CourierID != "c1" || !trip.OfferExpiresAt.IsZero() {
		t.Fatalf("cancelled trip %+v", trip)
	}
}

func TestEventsCarryTripData(t *testing.T) {
	trip := newTrip(t)
	if _, err := trip.Propose(Candidate{CourierID: "c1"}, t0, OfferTTL); err != nil {
		t.Fatal(err)
	}
	if err := trip.Accept("c1", t0); err != nil {
		t.Fatal(err)
	}
	assigned := NewCourierAssigned("e1", trip, t0)
	if assigned.EventName() != "CourierAssigned" || assigned.AggregateID() != "trip-1" ||
		assigned.Tenant() != "tenant-1" || assigned.CourierID != "c1" || assigned.Version != 2 || assigned.ID() != "e1" {
		t.Fatalf("unexpected event %+v", assigned)
	}
	failed := NewDispatchFailed("e2", newTrip(t), 3, t0)
	if failed.EventName() != "DispatchFailed" || failed.Reason != ReasonNoCourierAvailable || failed.OffersMade != 3 ||
		!failed.OccurredOn().Equal(t0) {
		t.Fatalf("unexpected event %+v", failed)
	}
}

func TestOfferClose(t *testing.T) {
	o := Offer{ExpiresAt: t0.Add(OfferTTL), Outcome: OfferPending}
	if o.Expired(t0) {
		t.Fatal("fresh offer expired")
	}
	closed := o.Close(OfferRejected, t0)
	if closed.Outcome != OfferRejected || !closed.RespondedAt.Equal(t0) || o.Outcome != OfferPending {
		t.Fatalf("unexpected close %+v", closed)
	}
}
