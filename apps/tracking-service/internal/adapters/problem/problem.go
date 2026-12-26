// Package problem writes the errors of the HTTP adapters as RFC 9457 problem details.
package problem

import (
	"encoding/json"
	"net/http"
)

// Details is the body of an error.
type Details struct {
	Type   string `json:"type"`
	Title  string `json:"title"`
	Status int    `json:"status"`
	Detail string `json:"detail"`
	// OrderStatus is the current status of an order that cannot be tracked (409).
	OrderStatus string `json:"orderStatus,omitempty"`
}

// RetryAfter is the wait, in seconds, suggested with every 503.
const RetryAfter = "1"

// Write sends the error. It must not be cached.
func Write(w http.ResponseWriter, d Details) {
	d.Type = "about:blank"
	h := w.Header()
	h.Set("Content-Type", "application/problem+json")
	h.Set("Cache-Control", "no-store")
	if d.Status == http.StatusServiceUnavailable {
		h.Set("Retry-After", RetryAfter)
	}
	w.WriteHeader(d.Status)
	_ = json.NewEncoder(w).Encode(d)
}

// Unavailable is the answer to a temporary failure; the cause goes only to the log.
func Unavailable() Details {
	return Details{Title: "Tracking unavailable", Status: http.StatusServiceUnavailable,
		Detail: "The request cannot be handled now; try again."}
}
