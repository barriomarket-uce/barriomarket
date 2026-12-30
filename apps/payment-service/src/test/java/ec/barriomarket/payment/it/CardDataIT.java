package ec.barriomarket.payment.it;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ec.barriomarket.payment.domain.model.OrderState;
import ec.barriomarket.payment.it.HookedGateway.Step;
import ec.barriomarket.payment.ports.out.GatewayUnavailableException;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.serialization.ByteArrayDeserializer;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.slf4j.LoggerFactory;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Sends cards in valid, invalid and malformed requests, and looks for them in the logs, the answers, the metrics,
 * every table and every event.
 */
@ExtendWith(OutputCaptureExtension.class)
class CardDataIT extends AbstractIntegrationTest {

    /** Not hexadecimal, so no UUID has it. A valid CVC only has digits: see {@link #found}. */
    private static final String BAD_CVC = "Z7Q";
    private static final String CVC = "907";
    private static final String EXPIRY = "11/47";
    private static final String PAST_EXPIRY = "11/19";
    private static final String BAD_EXPIRY = "47-11x";

    /** No test card: it could be a real one. */
    private static final String OTHER = "5105105105105100";

    private static final List<String> NUMBERS = List.of(Instance.APPROVED, Instance.DECLINED,
            Instance.INSUFFICIENT_FUNDS, Instance.NO_ANSWER, OTHER);

    private static final Pattern UUIDS = Pattern.compile("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}");
    private static final Pattern TIMES = Pattern.compile("\\d{2}:\\d{2}:\\d{2}[.,]\\d{3,9}");

    private static String grouped(String number, String separator) {
        return String.join(separator, number.substring(0, 4), number.substring(4, 8), number.substring(8, 12),
                number.substring(12));
    }

    private static List<String> needles() {
        List<String> needles = new ArrayList<>(List.of(BAD_CVC, EXPIRY, PAST_EXPIRY, BAD_EXPIRY,
                // The expiry as a YearMonth
                "2047-11", "2019-11"));
        for (String number : NUMBERS) {
            needles.addAll(List.of(number, grouped(number, " "), grouped(number, "-"),
                    // Not even the last digits, as a receipt shows them
                    "*" + number.substring(12), "\u2022" + number.substring(12)));
        }
        return needles;
    }

    /** The valid CVC is looked for as a whole number, without the UUIDs and the fractions of a second. */
    private static List<String> found(String text) {
        List<String> found = new ArrayList<>(needles().stream().filter(text::contains).toList());
        String clean = TIMES.matcher(UUIDS.matcher(text).replaceAll("<uuid>")).replaceAll("<time>");
        if (Pattern.compile("(?<![0-9A-Za-z.])" + CVC + "(?![0-9A-Za-z])").matcher(clean).find()) {
            found.add(CVC);
        }
        return found;
    }

    private static String json(String orderId, String number, String cvc, String expiry) {
        return """
                {"orderId":"%s","card":{"number":"%s","cvc":"%s","expiry":"%s"}}""".formatted(orderId, number, cvc, expiry);
    }

    @ParameterizedTest
    @ValueSource(strings = {"INFO", "DEBUG"})
    void nothingOfACardIsLeftAnywhere(String level, CapturedOutput output) {
        List<Logger> loggers = List.of("ec.barriomarket", "org.springframework.web", "org.springframework.http",
                "org.springframework.jdbc", "org.springframework.boot.web").stream()
                .map(name -> (Logger) LoggerFactory.getLogger(name)).toList();
        loggers.forEach(logger -> logger.setLevel(Level.toLevel(level)));
        try {
            Map<String, String> places = new LinkedHashMap<>();
            StringBuilder answers = new StringBuilder();
            sendEverything(answers);
            places.put("answers", answers.toString());
            places.put("metrics", first.get("/actuator/prometheus"));
            places.put("tables", tables());
            places.put("events", rawEvents());
            places.put("logs", output.getAll());
            if (level.equals("DEBUG")) {
                // Spring did log the requests
                assertThat(places.get("logs")).contains("DispatcherServlet", "\"/api/v1/payments\"");
            }
            places.forEach((place, text) -> {
                assertThat(found(text)).as(place).isEmpty();
                System.out.println("No card in " + place + " (" + text.length() + " characters)");
            });
            // The places are the ones that they should be, and the same search finds everything when it is there
            assertThat(places.get("answers")).contains("PAYMENT_APPROVED", "TEST_CARDS_ONLY", "INVALID_REQUEST");
            assertThat(places.get("metrics")).contains("payment_charges_total", "http_server_requests_seconds_count");
            assertThat(places.get("tables")).contains("payments ", "simulated_gateway_charges ", "outbox_events ");
            assertThat(places.get("events")).contains("USD");
            assertThat(places.get("logs")).contains("is left in process");
            String everything = "card=" + String.join(". card=", needles()) + ". cvc=" + CVC + ",";
            places.forEach((place, text) -> assertThat(found(text + everything)).as(place)
                    .containsExactlyElementsOf(Stream.concat(needles().stream(), Stream.of(CVC)).toList()));
        } finally {
            loggers.forEach(logger -> logger.setLevel(null));
        }
    }

    private void sendEverything(StringBuilder answers) {
        for (String number : NUMBERS) {
            for (String text : List.of(number, grouped(number, " "), grouped(number, "-"))) {
                TestOrder order = newOrder();
                answers.append(first.payAs(order.customer(), json(order.id().toString(), text, CVC, EXPIRY)).text());
                answers.append(first.read(order).text());
            }
            TestOrder order = newOrder();
            String id = order.id().toString();
            for (String body : List.of(
                    json(id, number, BAD_CVC, EXPIRY), json(id, number, CVC, PAST_EXPIRY),
                    json(id, number, CVC, BAD_EXPIRY), json(number, number, CVC, EXPIRY),
                    json(id, number + CVC, CVC, EXPIRY),
                    // Malformed: cut, without quotes, with the types changed, and with the card in the wrong place
                    json(id, number, CVC, EXPIRY).substring(0, 95),
                    json(id, number, CVC, EXPIRY).replace("\"" + number + "\"", number),
                    json(id, number, CVC, EXPIRY).replace("\"" + CVC + "\"", BAD_CVC),
                    json(id, number, CVC, EXPIRY).replace(",\"cvc\"", "\"cvc\""),
                    "{\"orderId\":\"" + id + "\",\"card\":\"" + number + " " + CVC + " " + EXPIRY + "\"}",
                    "[" + number + "]", "\"" + number + "\"", number, number + " " + CVC + " " + EXPIRY,
                    "<card>" + number + "</card>", json(id, number, CVC, EXPIRY) + " ".repeat(5000))) {
                Instance.Answer answer = first.payAs(order.customer(), body);
                assertThat(answer.status()).isIn(400, 422);
                answers.append(answer.text());
            }
        }
        // The errors after the card was read, and a refund
        TestOrder failed = newOrder();
        first.gateway().on(Step.AFTER_CHARGE, key -> {
            throw new GatewayUnavailableException("No answer");
        });
        answers.append(first.pay(failed, Instance.APPROVED).text());
        first.gateway().crash(Step.AFTER_CHARGE);
        answers.append(first.pay(newOrder(), Instance.APPROVED).text());
        first.gateway().reset();
        track(failed.now(OrderState.CANCELLED));
        resolve(first, failed);
        resolve(first, failed);
        assertThat(events(failed)).containsExactly("PaymentCaptured", "PaymentRefunded");
    }

    /** Every row of every table, as text. */
    private String tables() {
        StringBuilder text = new StringBuilder();
        for (String table : db.sql("SELECT tablename FROM pg_tables WHERE schemaname = 'payment'").query(String.class).list()) {
            db.sql("SELECT t::text FROM payment.\"" + table + "\" t").query(String.class).list()
                    .forEach(row -> text.append(table).append(' ').append(row).append('\n'));
        }
        return text.toString();
    }

    /** Everything in payment-events once the outbox is empty: keys, values and headers, as they are in Kafka. */
    private String rawEvents() {
        org.awaitility.Awaitility.await().atMost(Duration.ofSeconds(30)).until(() ->
                db.sql("SELECT count(*) FROM outbox_events WHERE published_at IS NULL").query(Integer.class).single() == 0);
        StringBuilder text = new StringBuilder();
        try (KafkaConsumer<byte[], byte[]> consumer = new KafkaConsumer<>(Map.of("bootstrap.servers", bootstrapServers()),
                new ByteArrayDeserializer(), new ByteArrayDeserializer())) {
            List<TopicPartition> partitions = consumer.partitionsFor("payment-events").stream()
                    .map(info -> new TopicPartition(info.topic(), info.partition())).toList();
            consumer.assign(partitions);
            consumer.seekToBeginning(partitions);
            Map<TopicPartition, Long> end = consumer.endOffsets(partitions);
            while (partitions.stream().anyMatch(partition -> consumer.position(partition) < end.get(partition))) {
                for (ConsumerRecord<byte[], byte[]> record : consumer.poll(Duration.ofMillis(500))) {
                    text.append(new String(record.key(), StandardCharsets.UTF_8)).append(' ')
                            .append(new String(record.value(), StandardCharsets.UTF_8)).append('\n');
                    record.headers().forEach(header ->
                            text.append(new String(header.value(), StandardCharsets.UTF_8)).append('\n'));
                }
            }
        }
        return text.toString();
    }
}
