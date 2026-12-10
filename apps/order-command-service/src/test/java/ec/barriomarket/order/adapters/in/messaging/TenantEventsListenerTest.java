package ec.barriomarket.order.adapters.in.messaging;

import ec.barriomarket.order.domain.model.TenantStatus;
import ec.barriomarket.order.ports.in.RecordTenantStatusCommand;
import ec.barriomarket.tenant.events.v1.TenantPlanChanged;
import ec.barriomarket.tenant.events.v1.TenantReactivated;
import ec.barriomarket.tenant.events.v1.TenantRegistered;
import ec.barriomarket.tenant.events.v1.TenantSuspended;
import org.apache.avro.specific.SpecificRecord;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class TenantEventsListenerTest {

    private static final String TENANT = "4c89b905-7152-43d5-b67d-faed95558432";
    private static final Instant AT = Instant.parse("2026-12-10T12:00:00Z");

    private final List<RecordTenantStatusCommand> recorded = new ArrayList<>();
    private final TenantEventsListener listener = new TenantEventsListener(command -> {
        recorded.add(command);
        return true;
    });

    private static ConsumerRecord<String, SpecificRecord> record(SpecificRecord value) {
        return new ConsumerRecord<>("tenant-events", 0, 7L, TENANT, value);
    }

    @Test
    void suspendedMapsToSuspendedWithItsVersion() {
        listener.onEvent(record(TenantSuspended.newBuilder().setEventId("e1").setTenantId(TENANT)
                .setTenantVersion(4).setOccurredAt(AT).build()));

        assertThat(recorded).containsExactly(new RecordTenantStatusCommand(TENANT, TenantStatus.SUSPENDED, 4, AT));
    }

    @Test
    void registeredAndReactivatedMapToActive() {
        listener.onEvent(record(TenantRegistered.newBuilder().setEventId("e0").setTenantId(TENANT)
                .setTenantVersion(0).setOccurredAt(AT).setTradeName("Demo").setRuc("1790011674001")
                .setPlan("PRO").setStatus("ACTIVE").build()));
        listener.onEvent(record(TenantReactivated.newBuilder().setEventId("e2").setTenantId(TENANT)
                .setTenantVersion(2).setOccurredAt(AT).build()));

        assertThat(recorded).extracting(RecordTenantStatusCommand::status)
                .containsExactly(TenantStatus.ACTIVE, TenantStatus.ACTIVE);
        assertThat(recorded).extracting(RecordTenantStatusCommand::version).containsExactly(0L, 2L);
    }

    @Test
    void planChangesAreIgnored() {
        listener.onEvent(record(TenantPlanChanged.newBuilder().setEventId("e3").setTenantId(TENANT)
                .setTenantVersion(3).setOccurredAt(AT).setPreviousPlan("BASIC").setPlan("PRO").build()));

        assertThat(recorded).isEmpty();
    }
}
