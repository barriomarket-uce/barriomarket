package schema

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

// contractsDir is libs/contracts/mqtt relative to this package.
var contractsDir = filepath.Join("..", "..", "..", "..", "..", "..", "libs", "contracts", "mqtt")

func TestSchemasMatchContracts(t *testing.T) {
	update := os.Getenv("UPDATE_CONTRACTS") == "1"
	for _, n := range All {
		want, err := os.ReadFile(filepath.Join(contractsDir, n.FileName()))
		if err != nil {
			t.Fatalf("read contract: %v", err)
		}
		got, err := files.ReadFile(n.FileName())
		if err != nil {
			t.Fatalf("read embedded copy: %v", err)
		}
		if bytes.Equal(normalize(got), normalize(want)) {
			continue
		}
		if update {
			if err := os.WriteFile(n.FileName(), want, 0o644); err != nil {
				t.Fatal(err)
			}
			t.Logf("updated %s from the contract", n.FileName())
			continue
		}
		t.Errorf("%s differs from libs/contracts/mqtt; run the tests with UPDATE_CONTRACTS=1", n.FileName())
	}
}

func normalize(b []byte) []byte { return bytes.ReplaceAll(b, []byte("\r\n"), []byte("\n")) }

func TestValidPayloads(t *testing.T) {
	v, err := NewValidator()
	if err != nil {
		t.Fatal(err)
	}
	cases := map[Name]string{
		Telemetry:     `{"lat":-0.18,"lon":-78.47,"ts":1765368000000,"speed":22.5,"heading":180,"battery":80}`,
		Status:        `{"availability":"ONLINE","ts":1765368000000}`,
		Offer:         `{"tripId":"0b6a3f5e-8f0c-4c39-9f4e-3c1a2b9d7e10","orderId":"o-1","pickup":{"lat":-0.18,"lon":-78.47},"dropoff":{"lat":-0.2,"lon":-78.5},"distanceKm":0.8,"expiresAt":"2026-12-10T12:00:20Z"}`,
		OfferResponse: `{"tripId":"0b6a3f5e-8f0c-4c39-9f4e-3c1a2b9d7e10","accepted":true}`,
		TripEvent:     `{"tripId":"0b6a3f5e-8f0c-4c39-9f4e-3c1a2b9d7e10","event":"PICKED_UP","ts":1765368000000}`,
	}
	for n, payload := range cases {
		if err := v.Validate(n, []byte(payload)); err != nil {
			t.Errorf("%s: valid payload rejected: %v", n, err)
		}
	}
}

func TestInvalidPayloads(t *testing.T) {
	v, err := NewValidator()
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name    Name
		payload string
	}{
		{Telemetry, `{"lat":-0.18,"lon":-78.47}`},                                                              // missing ts
		{Telemetry, `{"lat":95,"lon":-78.47,"ts":1}`},                                                          // latitude out of range
		{Telemetry, `{"lat":-0.18,"lon":-78.47,"ts":1,"extra":true}`},                                          // unknown field
		{Status, `{"availability":"AWAY"}`},                                                                    // not in the enum
		{Status, `not json`},                                                                                   // not JSON
		{OfferResponse, `{"tripId":"not-a-uuid","accepted":true}`},                                             // uuid format
		{OfferResponse, `{"tripId":"0b6a3f5e-8f0c-4c39-9f4e-3c1a2b9d7e10"}`},                                   // missing accepted
		{OfferResponse, `{"tripId":"0b6a3f5e-8f0c-4c39-9f4e-3c1a2b9d7e10","accepted":"yes"}`},                  // wrong type
		{TripEvent, `{"tripId":"0b6a3f5e-8f0c-4c39-9f4e-3c1a2b9d7e10"}`},                                       // missing event
		{TripEvent, `{"tripId":"0b6a3f5e-8f0c-4c39-9f4e-3c1a2b9d7e10","event":"RETURNED"}`},                    // not in the enum
		{TripEvent, `{"tripId":"not-a-uuid","event":"DELIVERED"}`},                                             // uuid format
		{TripEvent, `{"tripId":"0b6a3f5e-8f0c-4c39-9f4e-3c1a2b9d7e10","event":"DELIVERED","courierId":"c-1"}`}, // the courier id is never in the payload
		{Offer, `{"tripId":"0b6a3f5e-8f0c-4c39-9f4e-3c1a2b9d7e10","orderId":"o","pickup":{"lat":0,"lon":0},"dropoff":{"lat":0,"lon":0},"expiresAt":"tomorrow"}`},
	}
	for _, c := range cases {
		if err := v.Validate(c.name, []byte(c.payload)); err == nil {
			t.Errorf("%s: invalid payload accepted: %s", c.name, c.payload)
		}
	}
	if err := v.Validate("unknown", []byte(`{}`)); err == nil {
		t.Error("unknown schema accepted")
	}
}
