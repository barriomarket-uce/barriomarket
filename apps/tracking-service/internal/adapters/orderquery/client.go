// Package orderquery reads orders from order-query-service over REST. It forwards the identity of the
// caller, so that service decides who can see each order and the rules are not repeated here
// (ADR-004).
package orderquery

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

const (
	// DefaultTimeout is the budget of one request, connection and body included.
	DefaultTimeout = time.Second
	// maxBody is far larger than any order.
	maxBody = 1 << 20
)

// Client implements ports.OrderReader.
type Client struct {
	base     string
	http     *http.Client
	duration *prometheus.HistogramVec
}

var _ ports.OrderReader = (*Client)(nil)

// New creates a client for the service at baseURL (for example http://order-query-service.bm-apps.svc).
func New(baseURL string, timeout time.Duration, reg prometheus.Registerer) (*Client, error) {
	u, err := url.Parse(baseURL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, fmt.Errorf("invalid order-query-service URL %q", baseURL)
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	transport.MaxIdleConnsPerHost = 10
	c := &Client{
		base: strings.TrimRight(baseURL, "/"),
		http: &http.Client{
			Timeout:   timeout,
			Transport: transport,
			// The identity headers must not follow a redirect.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		duration: promauto.With(reg).NewHistogramVec(prometheus.HistogramOpts{
			Name:    "tracking_order_query_seconds",
			Help:    "Requests to order-query-service by result (ok, not_found, error).",
			Buckets: []float64{0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1},
		}, []string{"result"}),
	}
	for _, result := range []string{"ok", "not_found", "error"} {
		c.duration.WithLabelValues(result)
	}
	return c, nil
}

// Close releases the idle connections.
func (c *Client) Close() { c.http.CloseIdleConnections() }

// order has the fields of OrderResponse that tracking uses.
type order struct {
	OrderID    string    `json:"orderId"`
	Status     string    `json:"status"`
	TripID     string    `json:"tripId"`
	CourierID  string    `json:"courierId"`
	AssignedAt time.Time `json:"assignedAt"`
}

// Order implements ports.OrderReader.
func (c *Client) Order(ctx context.Context, orderID string, caller ports.Identity, correlationID string) (domain.Order, error) {
	start := time.Now()
	found, result, err := c.get(ctx, orderID, caller, correlationID)
	c.duration.WithLabelValues(result).Observe(time.Since(start).Seconds())
	return found, err
}

func (c *Client) get(ctx context.Context, orderID string, caller ports.Identity, correlationID string) (domain.Order, string, error) {
	fail := func(err error) (domain.Order, string, error) {
		return domain.Order{}, "error", fmt.Errorf("%w: order-query-service: %w", ports.ErrUnavailable, err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.base+"/api/v1/orders/"+url.PathEscape(orderID), nil)
	if err != nil {
		return fail(err)
	}
	groups := make([]string, len(caller.Groups))
	for i, g := range caller.Groups {
		groups[i] = string(g)
	}
	if caller.TenantID != "" {
		req.Header.Set("X-Tenant-Id", caller.TenantID)
	}
	req.Header.Set("X-User-Id", caller.UserID)
	req.Header.Set("X-User-Groups", strings.Join(groups, ","))
	req.Header.Set("X-Correlation-Id", correlationID)
	req.Header.Set("Accept", "application/json")

	resp, err := c.http.Do(req)
	if err != nil {
		return fail(err)
	}
	defer resp.Body.Close()
	body := io.LimitReader(resp.Body, maxBody)
	switch resp.StatusCode {
	case http.StatusOK:
		var o order
		if err := json.NewDecoder(body).Decode(&o); err != nil {
			return fail(err)
		}
		if o.OrderID == "" || o.Status == "" {
			return fail(fmt.Errorf("incomplete order"))
		}
		return domain.Order{OrderID: o.OrderID, Status: domain.OrderStatus(o.Status), TripID: o.TripID,
			CourierID: o.CourierID, AssignedAt: o.AssignedAt}, "ok", nil
	case http.StatusNotFound:
		_, _ = io.Copy(io.Discard, body)
		return domain.Order{}, "not_found", ports.ErrOrderNotFound
	default:
		_, _ = io.Copy(io.Discard, body)
		return fail(fmt.Errorf("status %d", resp.StatusCode))
	}
}
