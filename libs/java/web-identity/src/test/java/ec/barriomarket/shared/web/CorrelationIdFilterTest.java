package ec.barriomarket.shared.web;

import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

class CorrelationIdFilterTest {

    private final CorrelationIdFilter filter = new CorrelationIdFilter();

    private String correlationIdSeenBy(MockHttpServletRequest request, MockHttpServletResponse response)
            throws Exception {
        AtomicReference<String> seen = new AtomicReference<>();
        filter.doFilter(request, response, (req, res) -> seen.set(MDC.get(CorrelationIdFilter.MDC_KEY)));
        return seen.get();
    }

    @Test
    void keepsAValidIncomingIdAndEchoesIt() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.addHeader("X-Correlation-Id", "req-123");
        MockHttpServletResponse response = new MockHttpServletResponse();

        assertThat(correlationIdSeenBy(request, response)).isEqualTo("req-123");
        assertThat(response.getHeader("X-Correlation-Id")).isEqualTo("req-123");
        assertThat(MDC.get(CorrelationIdFilter.MDC_KEY)).isNull();
    }

    @Test
    void replacesAMissingOrInvalidId() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.addHeader("X-Correlation-Id", "bad id with spaces");
        MockHttpServletResponse response = new MockHttpServletResponse();

        String generated = correlationIdSeenBy(request, response);

        assertThat(generated).hasSize(36).isNotEqualTo("bad id with spaces");
        assertThat(response.getHeader("X-Correlation-Id")).isEqualTo(generated);
    }
}
