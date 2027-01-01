package ec.barriomarket.shared.outbox;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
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
import java.util.List;
import java.util.Map;

/**
 * Avro JSON encoding of the outbox payloads. The event type of a record is its Avro record name;
 * decoding a payload gives back a record equal to the encoded one.
 */
public final class AvroJsonCodec implements OutboxPayloadCodec {

    private static final ObjectMapper JSON = new ObjectMapper();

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
        try {
            Schema written = writtenWith(schema, json);
            DatumReader<SpecificRecord> reader = new SpecificDatumReader<>(written, schema, SpecificData.getForClass(type));
            return reader.read(null, DecoderFactory.get().jsonDecoder(written, json));
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot decode " + eventType, e);
        }
    }

    /**
     * The schema that the row was written with. The JSON decoder of Avro ignores the defaults, so a row from before an
     * optional field existed would fail, and it would stop the relay: the rows go out in order. Without the fields that
     * the row lacks, the resolution of schemas gives them their default. Only for the fields of the event itself, not
     * for the ones of its nested records.
     */
    private static Schema writtenWith(Schema schema, String json) throws IOException {
        JsonNode row = JSON.readTree(json);
        List<Schema.Field> present = schema.getFields().stream()
                .filter(field -> row.has(field.name()) || !field.hasDefaultValue())
                .toList();
        if (present.size() == schema.getFields().size()) {
            return schema;
        }
        return Schema.createRecord(schema.getName(), schema.getDoc(), schema.getNamespace(), false,
                present.stream().map(field -> new Schema.Field(field, field.schema())).toList());
    }
}
