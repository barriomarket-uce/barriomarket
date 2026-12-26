package httpserver

import (
	"errors"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"strconv"

	"github.com/barriomarket/tracking-service/internal/adapters/problem"
	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

// trackHandler serves GET /api/v1/tracking/orders/{orderId}/track.
type trackHandler struct {
	tracks ports.TrackUseCase
	log    *slog.Logger
}

type trackResponse struct {
	OrderID   string          `json:"orderId"`
	TripID    string          `json:"tripId"`
	Status    string          `json:"status"`
	Points    []pointResponse `json:"points"`
	NextAfter *int64          `json:"nextAfter"` // null in the last page
}

type pointResponse struct {
	Lat     float64  `json:"lat"`
	Lon     float64  `json:"lon"`
	Ts      int64    `json:"ts"`
	Speed   *float64 `json:"speed,omitempty"`
	Heading *float64 `json:"heading,omitempty"`
}

func (h *trackHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	order, ok := readOrderRequest(w, r)
	if !ok {
		return
	}
	req := ports.TrackRequest{OrderRequest: order, After: -1, Limit: domain.MaxTrackPage}
	if domain.MayTrack(order.Caller.Groups) { // otherwise the answer is 403, whatever the page
		var err error
		if req.After, req.Limit, err = readPage(r.URL.RawQuery); err != nil {
			problem.Write(w, problem.Details{Title: "Invalid page", Status: http.StatusBadRequest,
				Detail: "after must be an integer of 0 or more, and limit an integer from 1 to 1000."})
			return
		}
	}
	track, err := h.tracks.Track(r.Context(), req)
	if err != nil {
		writeOrderError(w, h.log, order, err, problem.Details{Title: "Order without a route",
			Detail: "The route is available once the order is IN_TRANSIT or DELIVERED."})
		return
	}
	points := make([]pointResponse, len(track.Points))
	for i, p := range track.Points {
		points[i] = pointResponse(p)
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, trackResponse{OrderID: track.OrderID, TripID: track.TripID,
		Status: string(track.Status), Points: points, NextAfter: track.NextAfter})
}

// readPage reads after and limit. A repeated parameter is an error: it is not clear which one counts.
func readPage(rawQuery string) (after int64, limit int, err error) {
	query, err := url.ParseQuery(rawQuery)
	if err != nil {
		return 0, 0, err
	}
	if after, err = readInteger(query, "after", -1, 0, math.MaxInt64); err != nil {
		return 0, 0, err
	}
	size, err := readInteger(query, "limit", domain.MaxTrackPage, 1, domain.MaxTrackPage)
	return after, int(size), err
}

func readInteger(query url.Values, name string, def, lowest, highest int64) (int64, error) {
	values, present := query[name]
	if !present {
		return def, nil
	}
	if len(values) != 1 {
		return 0, errors.New(name + " is repeated")
	}
	v, err := strconv.ParseInt(values[0], 10, 64)
	if err != nil {
		return 0, err
	}
	if v < lowest || v > highest {
		return 0, errors.New(name + " is out of range")
	}
	return v, nil
}
