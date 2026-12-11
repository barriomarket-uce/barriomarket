package system

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestClockIsUTC(t *testing.T) {
	if now := (Clock{}).Now(); now.Location() != time.UTC || time.Since(now) > time.Second {
		t.Fatalf("unexpected time %v", now)
	}
}

func TestUUIDs(t *testing.T) {
	a, b := UUIDs{}.NewID(), UUIDs{}.NewID()
	if a == b {
		t.Fatal("duplicate ids")
	}
	if _, err := uuid.Parse(a); err != nil {
		t.Fatal(err)
	}
}
