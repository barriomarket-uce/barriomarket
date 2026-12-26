package httpserver

import (
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/barriomarket/tracking-service/internal/adapters/problem"
	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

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

// ticketHandler serves POST /api/v1/tracking/orders/{orderId}/tickets.
type ticketHandler struct {
	tickets ports.TicketUseCase
	log     *slog.Logger
}

type ticketResponse struct {
	Ticket    string `json:"ticket"`
	ExpiresAt string `json:"expiresAt"`
}

func (h *ticketHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	correlationID := w.Header().Get(correlationHeader)
	orderID := r.PathValue("orderId")

	groups, err := parseGroups(r.Header.Get(groupsHeader))
	if err != nil {
		badIdentity(w)
		return
	}
	caller := ports.Identity{TenantID: r.Header.Get(tenantHeader), UserID: r.Header.Get(userHeader), Groups: groups}
	// The group is checked first, as in the other services: a GLOBAL_ADMIN has no tenant and gets 403.
	if domain.MayTrack(groups) {
		if !idPattern.MatchString(caller.TenantID) || !idPattern.MatchString(caller.UserID) {
			badIdentity(w)
			return
		}
		if id, err := uuid.Parse(orderID); err != nil || id.String() != strings.ToLower(orderID) {
			notFound(w)
			return
		}
	}

	issued, err := h.tickets.Issue(r.Context(), ports.TicketRequest{OrderID: orderID, Caller: caller, CorrelationID: correlationID})
	var notTrackable *ports.NotTrackableError
	switch {
	case err == nil:
		h.log.Info("ticket issued", "orderId", orderID, "tenantId", caller.TenantID, "correlationId", correlationID)
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusCreated, ticketResponse{Ticket: issued.Ticket.Reveal(),
			ExpiresAt: issued.ExpiresAt.UTC().Format(time.RFC3339Nano)})
	case errors.Is(err, ports.ErrForbidden):
		problem.Write(w, problem.Details{Title: "Forbidden", Status: http.StatusForbidden,
			Detail: "This operation requires one of the groups CUSTOMER, TENANT_OWNER, TENANT_STAFF."})
	case errors.Is(err, ports.ErrOrderNotFound):
		notFound(w)
	case errors.As(err, &notTrackable):
		problem.Write(w, problem.Details{Title: "Order not in transit", Status: http.StatusConflict,
			Detail: "Live tracking is available only while the order is IN_TRANSIT.", OrderStatus: string(notTrackable.Status)})
	default:
		h.log.Warn("ticket not issued", "orderId", orderID, "tenantId", caller.TenantID, "correlationId", correlationID, "error", err)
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
