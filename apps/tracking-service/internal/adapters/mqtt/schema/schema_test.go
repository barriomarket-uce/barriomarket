package schema

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestSchemaMatchesContract(t *testing.T) {
	contract := filepath.Join("..", "..", "..", "..", "..", "..", "libs", "contracts", "mqtt", telemetryFile)
	want, err := os.ReadFile(contract)
	if err != nil {
		t.Fatalf("read contract: %v", err)
	}
	if bytes.Equal(normalize(telemetry), normalize(want)) {
		return
	}
	if os.Getenv("UPDATE_CONTRACTS") == "1" {
		if err := os.WriteFile(telemetryFile, want, 0o644); err != nil {
			t.Fatal(err)
		}
		t.Logf("updated %s from the contract", telemetryFile)
		return
	}
	t.Errorf("%s differs from libs/contracts/mqtt; run the tests with UPDATE_CONTRACTS=1", telemetryFile)
}

func normalize(b []byte) []byte { return bytes.ReplaceAll(b, []byte("\r\n"), []byte("\n")) }

func TestTelemetry(t *testing.T) {
	v, err := NewValidator()
	if err != nil {
		t.Fatal(err)
	}
	for _, ok := range []string{
		`{"lat":-0.18,"lon":-78.47,"ts":1765368000000,"speed":22.5,"heading":180,"battery":80}`,
		`{"lat":-0.18,"lon":-78.47,"ts":1765368000000}`,
	} {
		if err := v.Telemetry([]byte(ok)); err != nil {
			t.Errorf("rejected %s: %v", ok, err)
		}
	}
	for _, bad := range []string{
		`{"lat":-0.18,"lon":-78.47}`,
		`{"lat":95,"lon":-78.47,"ts":1}`,
		`{"lat":-0.18,"lon":-78.47,"ts":1.5}`,
		`{"lat":-0.18,"lon":-78.47,"ts":1,"courierId":"c-1"}`,
		`not json`,
	} {
		if err := v.Telemetry([]byte(bad)); err == nil {
			t.Errorf("accepted %s", bad)
		}
	}
}
