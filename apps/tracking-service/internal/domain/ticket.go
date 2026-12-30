package domain

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"io"
	"log/slog"
	"time"
)

const (
	// TicketTTL is how long a ticket can be used.
	TicketTTL = 30 * time.Second
	// ticketBytes is the size of the random value: 256 bits.
	ticketBytes = 32
)

// Ticket authorizes one WebSocket connection. It is a secret: formatting or logging it prints a
// placeholder, and only Reveal returns the value.
type Ticket struct{ value string }

// NewTicket creates a ticket from a source of random bytes.
func NewTicket(random io.Reader) (Ticket, error) {
	raw := make([]byte, ticketBytes)
	if _, err := io.ReadFull(random, raw); err != nil {
		return Ticket{}, fmt.Errorf("ticket: %w", err)
	}
	return Ticket{value: base64.RawURLEncoding.EncodeToString(raw)}, nil
}

// ParseTicket reads the ticket sent by a client; false when it cannot be one.
func ParseTicket(value string) (Ticket, bool) {
	raw, err := base64.RawURLEncoding.Strict().DecodeString(value)
	if err != nil || len(raw) != ticketBytes {
		return Ticket{}, false
	}
	return Ticket{value: value}, true
}

// Reveal returns the value, for the client that asked for the ticket.
func (t Ticket) Reveal() string { return t.value }

// Hash identifies the ticket in the store, which never holds its value.
func (t Ticket) Hash() string {
	sum := sha256.Sum256([]byte(t.value))
	return hex.EncodeToString(sum[:])
}

const redacted = "[ticket]"

// Format hides the value for every fmt verb.
func (t Ticket) Format(f fmt.State, _ rune) { _, _ = io.WriteString(f, redacted) }

// LogValue hides the value in the logs.
func (t Ticket) LogValue() slog.Value { return slog.StringValue(redacted) }

// Group is a Cognito group of the platform (ADR-014).
type Group string

const (
	GroupCustomer    Group = "CUSTOMER"
	GroupTenantOwner Group = "TENANT_OWNER"
	GroupTenantStaff Group = "TENANT_STAFF"
)

// IsMerchant reports whether one of the groups works for a tenant. Only they have one: a customer buys in
// any store (BM-57).
func IsMerchant(groups []Group) bool {
	for _, g := range groups {
		if g == GroupTenantOwner || g == GroupTenantStaff {
			return true
		}
	}
	return false
}

// MayTrack reports whether one of the groups may ask for a ticket or a route. Which orders the caller can
// see is decided by order-query-service.
func MayTrack(groups []Group) bool {
	for _, g := range groups {
		switch g {
		case GroupCustomer, GroupTenantOwner, GroupTenantStaff:
			return true
		}
	}
	return false
}
