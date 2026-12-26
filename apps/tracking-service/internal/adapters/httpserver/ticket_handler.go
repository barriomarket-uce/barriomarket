package httpserver

import (
	"log/slog"
	"net/http"
	"time"

	"github.com/barriomarket/tracking-service/internal/adapters/problem"
	"github.com/barriomarket/tracking-service/internal/ports"
)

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
	req, ok := readOrderRequest(w, r)
	if !ok {
		return
	}
	issued, err := h.tickets.Issue(r.Context(), req)
	if err != nil {
		writeOrderError(w, h.log, req, err, problem.Details{Title: "Order not in transit",
			Detail: "Live tracking is available only while the order is IN_TRANSIT."})
		return
	}
	h.log.Info("ticket issued", "orderId", req.OrderID, "tenantId", req.Caller.TenantID, "correlationId", req.CorrelationID)
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusCreated, ticketResponse{Ticket: issued.Ticket.Reveal(),
		ExpiresAt: issued.ExpiresAt.UTC().Format(time.RFC3339Nano)})
}
