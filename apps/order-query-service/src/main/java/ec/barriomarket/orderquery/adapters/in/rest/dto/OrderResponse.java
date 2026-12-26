package ec.barriomarket.orderquery.adapters.in.rest.dto;

import ec.barriomarket.orderquery.domain.model.OrderView;
import ec.barriomarket.orderquery.domain.model.ReadStatus;
import io.swagger.v3.oas.annotations.media.Schema;

import java.time.Instant;
import java.util.List;

@Schema(description = "Order as projected from order-events, order-ready-topic and fleet-events (eventually consistent)")
public record OrderResponse(
        String orderId,
        String tenantId,
        String customerId,
        @Schema(description = "ASSIGNED once a courier accepted a READY_FOR_PICKUP order") ReadStatus status,
        @Schema(description = "Version of the order aggregate the projection has reached") long orderVersion,
        String currency,
        List<OrderLineResponse> lines,
        @Schema(description = "Decimal string with scale 2", example = "1.50") String deliveryFee,
        @Schema(description = "Decimal string with scale 2", example = "0.00") String discount,
        @Schema(description = "Decimal string with scale 2", example = "10.50") String total,
        GeoPointResponse pickup,
        GeoPointResponse dropoff,
        @Schema(description = "Assigned courier; null until CourierAssigned") String courierId,
        String tripId,
        DispatchFailureResponse dispatchFailure,
        String cancellationReason,
        @Schema(description = "Why the merchant rejected the order; null unless REJECTED") String rejectionReason,
        Instant createdAt,
        Instant paidAt,
        Instant acceptedAt,
        Instant readyAt,
        Instant cancelledAt,
        Instant rejectedAt,
        Instant assignedAt,
        @Schema(description = "When the courier picked the order up; null until IN_TRANSIT") Instant inTransitAt,
        @Schema(description = "When the courier delivered the order; null until DELIVERED") Instant deliveredAt,
        @Schema(description = "Last change of this projection") Instant updatedAt) {

    public static OrderResponse from(OrderView view) {
        OrderView.Snapshot s = view.snapshot();
        return new OrderResponse(s.orderId(), s.tenantId(), s.customerId(), s.status(), s.orderVersion(),
                s.currency(), s.lines().stream().map(OrderLineResponse::from).toList(), s.deliveryFee(),
                s.discount(), s.total(), GeoPointResponse.from(s.pickup()), GeoPointResponse.from(s.dropoff()),
                s.courierId(), s.tripId(), DispatchFailureResponse.from(s.dispatchFailure()),
                s.cancellationReason(), s.rejectionReason(), s.createdAt(), s.paidAt(), s.acceptedAt(), s.readyAt(),
                s.cancelledAt(), s.rejectedAt(), s.assignedAt(), s.inTransitAt(), s.deliveredAt(), s.updatedAt());
    }
}
