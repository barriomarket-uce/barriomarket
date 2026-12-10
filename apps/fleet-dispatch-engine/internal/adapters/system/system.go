// Package system provides the wall clock and the UUID generator used in production.
package system

import (
	"time"

	"github.com/google/uuid"

	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// Clock is the UTC wall clock.
type Clock struct{}

var _ ports.Clock = Clock{}

// Now returns the current UTC time.
func (Clock) Now() time.Time { return time.Now().UTC() }

// UUIDs generates random (v4) UUIDs.
type UUIDs struct{}

var _ ports.IDGenerator = UUIDs{}

// NewID returns a new UUID string.
func (UUIDs) NewID() string { return uuid.NewString() }
