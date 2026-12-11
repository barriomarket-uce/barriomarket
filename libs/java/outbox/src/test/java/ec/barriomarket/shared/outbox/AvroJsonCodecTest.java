package ec.barriomarket.shared.outbox;

import ec.barriomarket.shared.outbox.test.v1.SampleEvent;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AvroJsonCodecTest {

    private final AvroJsonCodec codec = new AvroJsonCodec(Map.of("SampleEvent", SampleEvent.class));

    @Test
    void decodesWhatItEncodes() {
        SampleEvent event = SampleEvent.newBuilder().setEventId("e-1").setTenantId("t-1").setAmount("2.00")
                .setOccurredAt(Instant.parse("2026-12-10T16:00:00Z")).build();

        String json = codec.toJson(event);

        assertThat(json).contains("\"eventId\":\"e-1\"");
        assertThat(codec.fromJson("SampleEvent", json)).isEqualTo(event);
        assertThat(AvroJsonCodec.eventType(event)).isEqualTo("SampleEvent");
    }

    @Test
    void rejectsUnknownEventTypes() {
        assertThatThrownBy(() -> codec.fromJson("Other", "{}"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Unknown event type: Other");
    }
}
