package redisgeo

import "testing"

func TestKeys(t *testing.T) {
	if CourierKey("c-1") != "fleet:courier:c-1" {
		t.Fatal(CourierKey("c-1"))
	}
	if LockKey("c-1") != "fleet:lock:courier:c-1" {
		t.Fatal(LockKey("c-1"))
	}
	if GeoKey != "fleet:geo:available" {
		t.Fatal(GeoKey)
	}
}
