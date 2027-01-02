package ec.barriomarket.tenant.it;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Stands between a service and PostgreSQL to lose the next COMMIT, or its answer. The connections must use
 * prepareThreshold=0, so that the text of the statement always travels.
 */
final class PostgresProxy implements AutoCloseable {

    enum Fault {
        /** The commit waits in the network, and arrives when the test says so. The service gets no answer. */
        LATE_COMMIT,
        /** The commit arrives at once, and the connection is cut before the answer. */
        LOST_ANSWER,
        /** The connection is cut before the commit arrives. */
        LOST_COMMIT
    }

    private final ServerSocket server;
    private final String host;
    private final int port;
    private final AtomicReference<Fault> next = new AtomicReference<>();
    private final CountDownLatch deliver = new CountDownLatch(1);
    private final CountDownLatch delivered = new CountDownLatch(1);

    PostgresProxy(String host, int port) {
        this.host = host;
        this.port = port;
        try {
            server = new ServerSocket(0, 50, InetAddress.getLoopbackAddress());
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        Thread.startVirtualThread(this::accept);
    }

    int port() {
        return server.getLocalPort();
    }

    void loseTheNextCommit(Fault fault) {
        next.set(fault);
    }

    /** Lets the late commit arrive, and waits until PostgreSQL has it. */
    void deliver() {
        deliver.countDown();
        await(delivered);
    }

    private void accept() {
        try {
            while (true) {
                Socket client = server.accept();
                Socket database = new Socket(host, port);
                client.setTcpNoDelay(true);
                database.setTcpNoDelay(true);
                Thread.startVirtualThread(() -> toDatabase(client, database));
                Thread.startVirtualThread(() -> toClient(database, client));
            }
        } catch (IOException e) {
            // Closed
        }
    }

    private void toDatabase(Socket client, Socket database) {
        byte[] buffer = new byte[65536];
        try (database; client) {
            InputStream in = client.getInputStream();
            OutputStream out = database.getOutputStream();
            for (int read; (read = in.read(buffer)) > 0; ) {
                Fault fault = new String(buffer, 0, read, StandardCharsets.ISO_8859_1).contains("COMMIT")
                        ? next.getAndSet(null) : null;
                if (fault == Fault.LOST_COMMIT) {
                    return;
                }
                if (fault == Fault.LOST_ANSWER) {
                    client.close();
                }
                if (fault == Fault.LATE_COMMIT) {
                    await(deliver);
                }
                out.write(buffer, 0, read);
                out.flush();
                if (fault != null) {
                    // PostgreSQL finishes what it has already received
                    Thread.sleep(200);
                    delivered.countDown();
                    return;
                }
            }
        } catch (IOException | InterruptedException e) {
            // One of the sides closed the connection
        }
    }

    private static void toClient(Socket database, Socket client) {
        try {
            database.getInputStream().transferTo(client.getOutputStream());
        } catch (IOException e) {
            // The client left. What it sent still has to arrive, so the connection to the database stays open
        }
    }

    private static void await(CountDownLatch latch) {
        try {
            if (!latch.await(60, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Nobody continued");
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    @Override
    public void close() {
        try {
            server.close();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
