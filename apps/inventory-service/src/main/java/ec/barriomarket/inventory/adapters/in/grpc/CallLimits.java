package ec.barriomarket.inventory.adapters.in.grpc;

import io.grpc.ForwardingServerCall.SimpleForwardingServerCall;
import io.grpc.ForwardingServerCallListener.SimpleForwardingServerCallListener;
import io.grpc.Metadata;
import io.grpc.ServerCall;
import io.grpc.ServerCallHandler;
import io.grpc.ServerInterceptor;
import io.grpc.Status;

import java.time.Duration;
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Answers every call in a bounded time, whatever the database does. The timeouts of the connection pool and of the
 * transaction end most calls before; this one covers their sum and a database that stops answering. The work of a
 * call that ran out of time goes on, so its result is unknown to the caller, who repeats it.
 *
 * <p>Calls above the limit are refused at once: they would only wait for one of the few connections.
 */
final class CallLimits implements ServerInterceptor {

    private final Duration timeout;
    private final Semaphore slots;
    private final ScheduledExecutorService timer;

    CallLimits(Duration timeout, int maxCalls, ScheduledExecutorService timer) {
        this.timeout = timeout;
        this.slots = new Semaphore(maxCalls);
        this.timer = timer;
    }

    @Override
    public <Q, A> ServerCall.Listener<Q> interceptCall(ServerCall<Q, A> call, Metadata headers,
                                                       ServerCallHandler<Q, A> next) {
        if (!slots.tryAcquire()) {
            call.close(Status.UNAVAILABLE.withDescription("Too many calls in progress"), new Metadata());
            return new ServerCall.Listener<>() {
            };
        }
        TimedCall<Q, A> timed = new TimedCall<>(call);
        timed.timeout = timer.schedule(timed::timeOut, timeout.toMillis(), TimeUnit.MILLISECONDS);
        ServerCall.Listener<Q> listener;
        try {
            listener = next.startCall(timed, headers);
        } catch (RuntimeException e) {
            timed.timeout.cancel(false);
            slots.release();
            throw e;
        }
        return new SlotListener<>(listener, slots, timed.timeout);
    }

    /** gRPC does not allow two threads to use a call at once, and here the timer is the second one. */
    private static final class TimedCall<Q, A> extends SimpleForwardingServerCall<Q, A> {

        private volatile Future<?> timeout;
        private boolean closed;

        private TimedCall(ServerCall<Q, A> call) {
            super(call);
        }

        private synchronized void timeOut() {
            close(Status.UNAVAILABLE.withDescription("The operation did not finish in time"), new Metadata());
        }

        @Override
        public synchronized void request(int numMessages) {
            super.request(numMessages);
        }

        @Override
        public synchronized void sendHeaders(Metadata headers) {
            if (!closed) {
                super.sendHeaders(headers);
            }
        }

        @Override
        public synchronized void sendMessage(A message) {
            if (!closed) {
                super.sendMessage(message);
            }
        }

        @Override
        public synchronized void close(Status status, Metadata trailers) {
            if (!closed) {
                closed = true;
                super.close(status, trailers);
            }
        }
    }

    /** Frees the slot when the work ends, which can be after the answer. */
    private static final class SlotListener<Q> extends SimpleForwardingServerCallListener<Q> {

        private final Semaphore slots;
        private final Future<?> timeout;
        private final AtomicBoolean released = new AtomicBoolean();

        private SlotListener(ServerCall.Listener<Q> delegate, Semaphore slots, Future<?> timeout) {
            super(delegate);
            this.slots = slots;
            this.timeout = timeout;
        }

        @Override
        public void onHalfClose() {
            try {
                super.onHalfClose();
            } finally {
                release();
            }
        }

        @Override
        public void onCancel() {
            try {
                super.onCancel();
            } finally {
                release();
            }
        }

        @Override
        public void onComplete() {
            try {
                super.onComplete();
            } finally {
                release();
            }
        }

        private void release() {
            if (released.compareAndSet(false, true)) {
                timeout.cancel(false);
                slots.release();
            }
        }
    }
}
