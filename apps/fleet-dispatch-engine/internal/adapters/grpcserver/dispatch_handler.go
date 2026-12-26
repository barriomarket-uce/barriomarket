package grpcserver

import (
	"context"
	"errors"
	"strings"
	"unicode"
	"unicode/utf8"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/grpcserver/fleetv1"
	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// maxIDLength is the size of the order_id and tenant_id columns.
const maxIDLength = 64

// dispatchHandler translates DispatchService calls to the use case.
type dispatchHandler struct {
	fleetv1.UnimplementedDispatchServiceServer
	trips ports.TripControlUseCase
}

// GetTrip returns the trip of an order.
func (h *dispatchHandler) GetTrip(ctx context.Context, req *fleetv1.GetTripRequest) (*fleetv1.GetTripResponse, error) {
	if err := validate(req.GetOrderId(), req.GetTenantId()); err != nil {
		return nil, err
	}
	trip, err := h.trips.GetTrip(ctx, req.GetOrderId(), req.GetTenantId())
	if err != nil {
		return nil, toStatus(ctx, err)
	}
	return &fleetv1.GetTripResponse{Trip: toProto(trip)}, nil
}

// CancelTrip stops the trip of an order.
func (h *dispatchHandler) CancelTrip(ctx context.Context, req *fleetv1.CancelTripRequest) (*fleetv1.CancelTripResponse, error) {
	if err := validate(req.GetOrderId(), req.GetTenantId()); err != nil {
		return nil, err
	}
	res, err := h.trips.CancelTrip(ctx, ports.TripCancellation{
		OrderID: req.GetOrderId(), TenantID: req.GetTenantId(), CorrelationID: correlationID(ctx),
	})
	if err != nil {
		return nil, toStatus(ctx, err)
	}
	return &fleetv1.CancelTripResponse{Cancelled: res.Cancelled, FinalStatus: toProtoStatus(res.FinalStatus)}, nil
}

func validate(orderID, tenantID string) error {
	for _, field := range []struct{ name, value string }{{"order_id", orderID}, {"tenant_id", tenantID}} {
		switch {
		case strings.TrimSpace(field.value) == "":
			return status.Errorf(codes.InvalidArgument, "%s is required", field.name)
		case utf8.RuneCountInString(field.value) > maxIDLength:
			return status.Errorf(codes.InvalidArgument, "%s is longer than %d characters", field.name, maxIDLength)
		case strings.ContainsFunc(field.value, unicode.IsControl):
			return status.Errorf(codes.InvalidArgument, "%s has invalid characters", field.name)
		}
	}
	return nil
}

// failure is a status whose cause is logged but never sent to the caller.
type failure struct {
	status *status.Status
	cause  error
}

func (f *failure) Error() string              { return f.status.Message() }
func (f *failure) GRPCStatus() *status.Status { return f.status }

// causeOf returns the internal cause of a failed call, or nil for an expected result.
func causeOf(err error) error {
	var f *failure
	if errors.As(err, &f) {
		return f.cause
	}
	return nil
}

// toStatus maps the errors of the use case. Any infrastructure error is UNAVAILABLE: both calls are
// safe to repeat.
func toStatus(ctx context.Context, err error) error {
	if errors.Is(err, ports.ErrTripNotFound) {
		return status.Error(codes.NotFound, "the order has no trip")
	}
	switch {
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		return &failure{status.New(codes.DeadlineExceeded, "deadline exceeded"), err}
	case errors.Is(ctx.Err(), context.Canceled):
		return &failure{status.New(codes.Canceled, "cancelled by the caller"), err}
	default:
		return &failure{status.New(codes.Unavailable, "the trip could not be processed; try again"), err}
	}
}

func toProto(t *domain.Trip) *fleetv1.Trip {
	return &fleetv1.Trip{
		TripId:    t.ID,
		OrderId:   t.OrderID,
		TenantId:  t.TenantID,
		CourierId: t.CourierID,
		Status:    toProtoStatus(t.Status),
		Pickup:    &fleetv1.GeoPoint{Latitude: t.Pickup.Lat, Longitude: t.Pickup.Lon},
		Dropoff:   &fleetv1.GeoPoint{Latitude: t.Dropoff.Lat, Longitude: t.Dropoff.Lon},
		UpdatedAt: timestamppb.New(t.UpdatedAt),
	}
}

// toProtoStatus maps the status; the contract uses the names of the domain with a prefix.
func toProtoStatus(s domain.TripStatus) fleetv1.TripStatus {
	return fleetv1.TripStatus(fleetv1.TripStatus_value["TRIP_STATUS_"+string(s)])
}
