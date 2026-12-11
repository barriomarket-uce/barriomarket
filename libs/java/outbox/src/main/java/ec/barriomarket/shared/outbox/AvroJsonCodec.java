package ec.barriomarket.shared.outbox;

import org.apache.avro.Schema;
import org.apache.avro.io.DatumReader;
import org.apache.avro.io.DatumWriter;
import org.apache.avro.io.DecoderFactory;
import org.apache.avro.io.Encoder;
import org.apache.avro.io.EncoderFactory;
import org.apache.avro.specific.SpecificData;
import org.apache.avro.specific.SpecificDatumReader;
import org.apache.avro.specific.SpecificDatumWriter;
import org.apache.avro.specific.SpecificRecord;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/**
 * Avro JSON encoding of the outbox payloads. The event type of a record is its Avro record name;
 * decoding a payload gives back a record equal to the encoded one.
 */
public final class AvroJsonCodec implements OutboxPayloadCodec {

    private final Map<String, Class<? extends SpecificRecord>> types;

    /** @param types the Avro classes this service publishes, keyed by event type */
    public AvroJsonCodec(Map<String, Class<? extends SpecificRecord>> types) {
        this.types = Map.copyOf(types);
    }

    /** Event type of a record: its Avro record name (for example OrderCreated). */
    public static String eventType(SpecificRecord record) {
        return record.getSchema().getName();
    }

    public String toJson(SpecificRecord record) {
        Schema schema = record.getSchema();
        @SuppressWarnings("unchecked")
        DatumWriter<SpecificRecord> writer =
                new SpecificDatumWriter<>(schema, SpecificData.getForClass(record.getClass()));
        try (ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Encoder encoder = EncoderFactory.get().jsonEncoder(schema, out);
            writer.write(record, encoder);
            encoder.flush();
            return out.toString(StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot encode " + schema.getFullName(), e);
        }
    }

    @Override
    public SpecificRecord fromJson(String eventType, String json) {
        Class<? extends SpecificRecord> type = types.get(eventType);
        if (type == null) {
            throw new IllegalArgumentException("Unknown event type: " + eventType);
        }
        Schema schema = SpecificData.get().getSchema(type);
        DatumReader<SpecificRecord> reader = new SpecificDatumReader<>(schema, schema, SpecificData.getForClass(type));
        try {
            return reader.read(null, DecoderFactory.get().jsonDecoder(schema, json));
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot decode " + eventType, e);
        }
    }
}
