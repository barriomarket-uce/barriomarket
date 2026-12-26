package system

import (
	"testing"
	"time"
)

func TestClockIsUTC(t *testing.T) {
	if now := (Clock{}).Now(); now.Location() != time.UTC || time.Since(now) > time.Second {
		t.Fatalf("unexpected time %v", now)
	}
}
