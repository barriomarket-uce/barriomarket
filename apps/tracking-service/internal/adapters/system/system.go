// Package system provides the wall clock used in production.
package system

import (
	"time"

	"github.com/barriomarket/tracking-service/internal/ports"
)

// Clock is the UTC wall clock.
type Clock struct{}

var _ ports.Clock = Clock{}

// Now returns the current UTC time.
func (Clock) Now() time.Time { return time.Now().UTC() }
