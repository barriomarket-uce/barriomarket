package grpcserver

import (
	"context"
	"log/slog"
	"path"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

const (
	// correlationKey is the metadata key with the correlation id, the same name as the HTTP header.
	correlationKey = "x-correlation-id"
	// maxCorrelationLength is the size of the correlation_id columns.
	maxCorrelationLength = 128
)

// observer counts and logs every call.
type observer struct {
	requests *prometheus.CounterVec
	log      *slog.Logger
}

func newObserver(reg prometheus.Registerer, log *slog.Logger) *observer {
	return &observer{
		log: log,
		requests: promauto.With(reg).NewCounterVec(prometheus.CounterOpts{
			Name: "grpc_requests_total",
			Help: "gRPC requests handled by method and status code.",
		}, []string{"method", "code"}),
	}
}

// unary records the result of a call. A panic becomes INTERNAL, so one bad request does not stop the
// dispatch of the other orders.
func (o *observer) unary(ctx context.Context, req any, info *grpc.UnaryServerInfo, handler grpc.UnaryHandler) (resp any, err error) {
	method, start := path.Base(info.FullMethod), time.Now()
	attrs := []any{"method", method, "correlationId", correlationID(ctx)}
	defer func() {
		if r := recover(); r != nil {
			o.log.Error("grpc handler panicked", append(attrs, "panic", r)...)
			resp, err = nil, status.Error(codes.Internal, "internal error")
		}
		code := status.Code(err)
		o.requests.WithLabelValues(method, code.String()).Inc()
		attrs = append(attrs, "code", code.String(), "durationMs", time.Since(start).Milliseconds())
		if cause := causeOf(err); cause != nil {
			o.log.Warn("grpc request failed", append(attrs, "error", cause)...)
			return
		}
		o.log.Info("grpc request", attrs...)
	}()
	return handler(ctx, req)
}

// correlationID reads the correlation id of the caller; empty when it is missing or too long.
func correlationID(ctx context.Context) string {
	values := metadata.ValueFromIncomingContext(ctx, correlationKey)
	if len(values) == 0 || len(values[0]) > maxCorrelationLength {
		return ""
	}
	return values[0]
}
