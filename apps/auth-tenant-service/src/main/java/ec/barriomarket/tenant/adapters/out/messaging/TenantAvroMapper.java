package ec.barriomarket.tenant.adapters.out.messaging;

import ec.barriomarket.tenant.domain.event.TenantEvent;
import ec.barriomarket.tenant.domain.event.TenantPlanChanged;
import ec.barriomarket.tenant.domain.event.TenantReactivated;
import ec.barriomarket.tenant.domain.event.TenantRegistered;
import ec.barriomarket.tenant.domain.event.TenantSuspended;
import ec.barriomarket.shared.outbox.AvroJsonCodec;
import ec.barriomarket.shared.outbox.OutboxPayloadCodec;
import org.apache.avro.specific.SpecificRecord;

import java.util.Map;

/**
 * Maps tenant events to their Avro records (libs/contracts/avro/tenant) and encodes them with the
 * Avro JSON encoding stored in the outbox payload.
 */
public final class TenantAvroMapper implements OutboxPayloadCodec {

    private final AvroJsonCodec codec = new AvroJsonCodec(Map.of(
            "TenantRegistered", ec.barriomarket.tenant.events.v1.TenantRegistered.class,
            "TenantSuspended", ec.barriomarket.tenant.events.v1.TenantSuspended.class,
            "TenantReactivated", ec.barriomarket.tenant.events.v1.TenantReactivated.class,
            "TenantPlanChanged", ec.barriomarket.tenant.events.v1.TenantPlanChanged.class));

    /** Event type stored in the outbox: the Avro record name. */
    public String eventType(TenantEvent event) {
        return event.getClass().getSimpleName();
    }

    public SpecificRecord toAvro(TenantEvent event) {
        String eventId = event.eventId().toString();
        String tenantId = event.tenantId().toString();
        return switch (event) {
            case TenantRegistered e -> ec.barriomarket.tenant.events.v1.TenantRegistered.newBuilder()
                    .setEventId(eventId).setTenantId(tenantId).setTenantVersion(e.tenantVersion())
                    .setOccurredAt(e.occurredAt())
                    .setTradeName(e.tradeName()).setRuc(e.ruc().value()).setPlan(e.plan().name())
                    .setStatus(e.status().name())
                    .build();
            case TenantSuspended e -> ec.barriomarket.tenant.events.v1.TenantSuspended.newBuilder()
                    .setEventId(eventId).setTenantId(tenantId).setTenantVersion(e.tenantVersion())
                    .setOccurredAt(e.occurredAt())
                    .build();
            case TenantReactivated e -> ec.barriomarket.tenant.events.v1.TenantReactivated.newBuilder()
                    .setEventId(eventId).setTenantId(tenantId).setTenantVersion(e.tenantVersion())
                    .setOccurredAt(e.occurredAt())
                    .build();
            case TenantPlanChanged e -> ec.barriomarket.tenant.events.v1.TenantPlanChanged.newBuilder()
                    .setEventId(eventId).setTenantId(tenantId).setTenantVersion(e.tenantVersion())
                    .setOccurredAt(e.occurredAt())
                    .setPreviousPlan(e.previousPlan().name()).setPlan(e.plan().name())
                    .build();
        };
    }

    public String toJson(SpecificRecord record) {
        return codec.toJson(record);
    }

    @Override
    public SpecificRecord fromJson(String eventType, String json) {
        return codec.fromJson(eventType, json);
    }
}
