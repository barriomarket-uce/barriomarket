package ec.barriomarket.tenant.adapters.out.messaging;

import ec.barriomarket.tenant.domain.event.TenantEvent;
import ec.barriomarket.tenant.domain.event.TenantPlanChanged;
import ec.barriomarket.tenant.domain.event.TenantReactivated;
import ec.barriomarket.tenant.domain.event.TenantRegistered;
import ec.barriomarket.tenant.domain.event.TenantSuspended;
import ec.barriomarket.tenant.domain.model.PlanTier;
import ec.barriomarket.tenant.domain.model.Ruc;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.TenantStatus;
import org.apache.avro.specific.SpecificRecord;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

import java.time.Instant;
import java.util.UUID;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

class TenantAvroMapperTest {

    private static final TenantId TENANT = TenantId.newId();
    private static final Instant AT = Instant.parse("2026-12-10T12:00:00.123Z");

    private final TenantAvroMapper mapper = new TenantAvroMapper();

    static Stream<TenantEvent> events() {
        return Stream.of(
                new TenantRegistered(UUID.randomUUID(), TENANT, 0, AT, "La Esquina", Ruc.of("1790011674001"),
                        PlanTier.BASIC, TenantStatus.ACTIVE),
                new TenantSuspended(UUID.randomUUID(), TENANT, 1, AT),
                new TenantReactivated(UUID.randomUUID(), TENANT, 2, AT),
                new TenantPlanChanged(UUID.randomUUID(), TENANT, 3, AT, PlanTier.BASIC, PlanTier.PRO));
    }

    @ParameterizedTest
    @MethodSource("events")
    void everyEventRoundTripsThroughTheOutboxJson(TenantEvent event) {
        SpecificRecord record = mapper.toAvro(event);
        String type = mapper.eventType(event);

        assertThat(type).isEqualTo(record.getSchema().getName()).isEqualTo(event.getClass().getSimpleName());
        assertThat(record.getSchema().getNamespace()).isEqualTo("ec.barriomarket.tenant.events.v1");
        assertThat(record.get(record.getSchema().getField("eventId").pos())).isEqualTo(event.eventId().toString());
        assertThat(record.get(record.getSchema().getField("tenantId").pos())).isEqualTo(TENANT.toString());
        assertThat(record.get(record.getSchema().getField("tenantVersion").pos())).isEqualTo(event.tenantVersion());
        assertThat(mapper.fromJson(type, mapper.toJson(record))).isEqualTo(record);
    }

    @Test
    void registeredCarriesTheTenantData() {
        var record = (ec.barriomarket.tenant.events.v1.TenantRegistered) mapper.toAvro(events().findFirst().orElseThrow());
        assertThat(record.getRuc()).isEqualTo("1790011674001");
        assertThat(record.getPlan()).isEqualTo("BASIC");
        assertThat(record.getStatus()).isEqualTo("ACTIVE");
        assertThat(record.getOccurredAt()).isEqualTo(AT);
    }

    @Test
    void planChangedCarriesBothPlans() {
        var record = (ec.barriomarket.tenant.events.v1.TenantPlanChanged) mapper.toAvro(
                new TenantPlanChanged(UUID.randomUUID(), TENANT, 3, AT, PlanTier.PRO, PlanTier.BASIC));
        assertThat(record.getPreviousPlan()).isEqualTo("PRO");
        assertThat(record.getPlan()).isEqualTo("BASIC");
    }
}
