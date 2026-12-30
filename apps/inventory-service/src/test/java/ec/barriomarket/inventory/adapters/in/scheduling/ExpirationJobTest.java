package ec.barriomarket.inventory.adapters.in.scheduling;

import ec.barriomarket.inventory.ports.in.ExpireReservationUseCase;
import org.junit.jupiter.api.Test;
import org.springframework.dao.QueryTimeoutException;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ExpirationJobTest {

    private final ExpireReservationUseCase expireReservation = mock(ExpireReservationUseCase.class);

    @Test
    void goesOnUntilThereAreNoMore() {
        when(expireReservation.expireNext()).thenReturn(true, true, false);

        new ExpirationJob(expireReservation, 10).expire();

        verify(expireReservation, times(3)).expireNext();
    }

    @Test
    void aPassHasALimit() {
        when(expireReservation.expireNext()).thenReturn(true);

        new ExpirationJob(expireReservation, 10).expire();

        verify(expireReservation, times(10)).expireNext();
    }

    @Test
    void aDatabaseErrorEndsThePassAndNotTheJob() {
        when(expireReservation.expireNext()).thenReturn(true).thenThrow(new QueryTimeoutException("slow"));

        assertThatCode(() -> new ExpirationJob(expireReservation, 10).expire()).doesNotThrowAnyException();
        verify(expireReservation, times(2)).expireNext();
    }
}
