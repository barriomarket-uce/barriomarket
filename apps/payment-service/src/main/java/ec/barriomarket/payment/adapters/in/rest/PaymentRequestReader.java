package ec.barriomarket.payment.adapters.in.rest;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import ec.barriomarket.payment.domain.exception.InvalidPaymentDataException;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.TestCard;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.time.Clock;
import java.time.YearMonth;
import java.time.ZoneId;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Reads the body of a payment, and the only place where the data of a card exists. It becomes a {@link TestCard}
 * here and the rest is forgotten: the body does not go through the message converters of Spring, whose logs and
 * errors repeat what they read, and no message of this class has anything of the request.
 */
@Component
class PaymentRequestReader {

    static final int MAX_BODY_BYTES = 4096;

    /** What the service needs from the request. */
    record PaymentRequest(OrderId orderId, TestCard card) {
    }

    private static final Map<String, TestCard> TEST_CARDS = Map.of(
            "4242424242424242", TestCard.APPROVED,
            "4000000000000002", TestCard.DECLINED,
            "4000000000009995", TestCard.INSUFFICIENT_FUNDS,
            "4000000000000119", TestCard.NO_ANSWER);
    private static final Pattern SEPARATORS = Pattern.compile("[ -]");
    private static final Pattern CVC = Pattern.compile("[0-9]{3}");
    private static final Pattern EXPIRY = Pattern.compile("(0[1-9]|1[0-2])/[0-9]{2}");
    private static final ZoneId ZONE = ZoneId.of("America/Guayaquil");

    private final ObjectMapper json = new ObjectMapper();
    private final Clock clock;

    PaymentRequestReader(Clock clock) {
        this.clock = clock;
    }

    PaymentRequest read(HttpServletRequest request) {
        JsonNode body = parse(request);
        OrderId orderId = orderId(text(body, "orderId"));
        JsonNode card = body.path("card");
        String number = text(card, "number");
        String cvc = text(card, "cvc");
        String expiry = text(card, "expiry");
        TestCard testCard = TEST_CARDS.get(SEPARATORS.matcher(number).replaceAll(""));
        if (testCard == null) {
            throw new TestCardsOnlyException();
        }
        if (!CVC.matcher(cvc).matches()) {
            throw new InvalidRequestException("The CVC is not valid");
        }
        if (!isCurrent(expiry)) {
            throw new InvalidRequestException("The expiry is not valid: it is MM/YY and cannot be in the past");
        }
        return new PaymentRequest(orderId, testCard);
    }

    private JsonNode parse(HttpServletRequest request) {
        JsonNode body = null;
        try {
            byte[] bytes = request.getInputStream().readNBytes(MAX_BODY_BYTES + 1);
            if (bytes.length <= MAX_BODY_BYTES) {
                body = json.readTree(bytes);
            }
        } catch (IOException e) {
            // The message of the exception quotes the body, so it ends here
        }
        if (body == null || !body.isObject()) {
            throw new InvalidRequestException("The body is not a valid JSON object of " + MAX_BODY_BYTES + " bytes at most");
        }
        return body;
    }

    private static String text(JsonNode parent, String field) {
        JsonNode value = parent.path(field);
        if (!value.isTextual()) {
            throw new InvalidRequestException("The field " + field + " is required and is a text");
        }
        return value.textValue();
    }

    private static OrderId orderId(String value) {
        try {
            return OrderId.of(value);
        } catch (InvalidPaymentDataException e) {
            throw new InvalidRequestException(e.getMessage());
        }
    }

    /** A card is valid until the last day of its month. */
    private boolean isCurrent(String expiry) {
        if (!EXPIRY.matcher(expiry).matches()) {
            return false;
        }
        YearMonth month = YearMonth.of(2000 + Integer.parseInt(expiry.substring(3)), Integer.parseInt(expiry.substring(0, 2)));
        return !month.isBefore(YearMonth.now(clock.withZone(ZONE)));
    }
}
