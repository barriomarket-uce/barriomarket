package ec.barriomarket.orderquery.adapters.in.rest;

import ec.barriomarket.orderquery.domain.exception.InvalidQueryException;
import ec.barriomarket.orderquery.ports.in.PageKey;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class CursorCodecTest {

    @Test
    void roundTripsTheKeysetPosition() {
        PageKey key = new PageKey(Instant.parse("2026-12-10T12:00:00.123456Z"), "8f3c2a10-5b7e-4c1d-9a2f-0e6b1d3c4a5f");

        String cursor = CursorCodec.encode(key);

        assertThat(cursor).matches("[A-Za-z0-9_-]+");
        assertThat(CursorCodec.decode(cursor)).isEqualTo(key);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "%%%", "bm90LWEtY3Vyc29y", "fDEyMw", "MjAyNi0xMi0xMFQxMjowMDowMFp8"})
    void anythingElseIsAnInvalidQuery(String cursor) {
        assertThatThrownBy(() -> CursorCodec.decode(cursor)).isInstanceOf(InvalidQueryException.class);
    }

    @Test
    void anOverlongCursorIsRejectedBeforeDecoding() {
        String longCursor = Base64.getUrlEncoder().encodeToString("x".repeat(300).getBytes(StandardCharsets.UTF_8));

        assertThatThrownBy(() -> CursorCodec.decode(longCursor)).isInstanceOf(InvalidQueryException.class);
    }
}
