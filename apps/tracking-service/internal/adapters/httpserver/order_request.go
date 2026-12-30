package httpserver

import (
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"strings"

	"github.com/google/uuid"

	"github.com/barriomarket/tracking-service/internal/adapters/problem"
	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

// What the ticket and the route of an order have in common: who asks, for which order, and the errors.

// Identity headers, set by Kong from the claims of a validated access token (ADR-014). The rules are
// the ones of IdentityHeaders in libs/java/web-identity.
const (
	tenantHeader = "X-Tenant-Id"
	userHeader   = "X-User-Id"
	groupsHeader = "X-User-Groups"
	maxGroups    = 32
)

var (
	idPattern    = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$`)
	groupPattern = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,128}$`)
)

var errIdentity = errors.New("invalid identity header")

// readOrderRequest reads the order and the identity of the caller. With false it has already answered.
func readOrderRequest(w http.ResponseWriter, r *http.Request) (ports.OrderRequest, bool) {
	groups, err := parseGroups(r.Header.Get(groupsHeader))
	if err != nil {
		badIdentity(w)
		return ports.OrderRequest{}, false
	}
	req := ports.OrderRequest{
		OrderID:       r.PathValue("orderId"),
		Caller:        ports.Identity{UserID: r.Header.Get(userHeader), Groups: groups},
		CorrelationID: w.Header().Get(correlationHeader),
	}
	// The tenant is required for a merchant and ignored for a customer, who belongs to none.
	merchant := domain.IsMerchant(groups)
	if merchant {
		req.Caller.TenantID = r.Header.Get(tenantHeader)
	}
	// The group is checked first, as in the other services: a GLOBAL_ADMIN has no tenant and gets 403
	// from the use case.
	if domain.MayTrack(groups) {
		if (merchant && !idPattern.MatchString(req.Caller.TenantID)) || !idPattern.MatchString(req.Caller.UserID) {
			badIdentity(w)
			return ports.OrderRequest{}, false
		}
		if id, err := uuid.Parse(req.OrderID); err != nil || id.String() != strings.ToLower(req.OrderID) {
			notFound(w)
			return ports.OrderRequest{}, false
		}
	}
	return req, true
}

// writeOrderError answers a refused request. conflict is the title and the detail of the 409.
func writeOrderError(w http.ResponseWriter, log *slog.Logger, req ports.OrderRequest, err error, conflict problem.Details) {
	var notTrackable *ports.NotTrackableError
	switch {
	case errors.Is(err, ports.ErrForbidden):
		problem.Write(w, problem.Details{Title: "Forbidden", Status: http.StatusForbidden,
			Detail: "This operation requires one of the groups CUSTOMER, TENANT_OWNER, TENANT_STAFF."})
	case errors.Is(err, ports.ErrOrderNotFound):
		notFound(w)
	case errors.As(err, &notTrackable):
		conflict.Status, conflict.OrderStatus = http.StatusConflict, string(notTrackable.Status)
		problem.Write(w, conflict)
	default:
		log.Warn("order request failed", "orderId", req.OrderID, "tenantId", req.Caller.TenantID,
			"correlationId", req.CorrelationID, "error", err)
		problem.Write(w, problem.Unavailable())
	}
}

func badIdentity(w http.ResponseWriter) {
	problem.Write(w, problem.Details{Title: "Invalid identity", Status: http.StatusBadRequest,
		Detail: "An identity header is missing or invalid."})
}

func notFound(w http.ResponseWriter) {
	problem.Write(w, problem.Details{Title: "Order not found", Status: http.StatusNotFound,
		Detail: "The order does not exist."})
}

// parseGroups reads the comma separated groups. No header means no group; a malformed one is rejected
// instead of being partly trusted.
func parseGroups(header string) ([]domain.Group, error) {
	if strings.TrimSpace(header) == "" {
		return nil, nil
	}
	names := strings.Split(header, ",")
	if len(names) > maxGroups {
		return nil, errIdentity
	}
	groups := make([]domain.Group, 0, len(names))
	for _, name := range names {
		name = strings.TrimSpace(name)
		if !groupPattern.MatchString(name) {
			return nil, errIdentity
		}
		groups = append(groups, domain.Group(name))
	}
	return groups, nil
}
