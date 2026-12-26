package events

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/hamba/avro/v2"
)

// contractsDir is libs/contracts/avro relative to this package.
var contractsDir = filepath.Join("..", "..", "..", "..", "..", "..", "libs", "contracts", "avro")

// TestGeneratedSchemasMatchContracts fails when an .avsc changed without regenerating the structs
// (npx nx run fleet-dispatch-engine:generate).
func TestGeneratedSchemasMatchContracts(t *testing.T) {
	cases := map[string]avro.Schema{
		"order/OrderReadyForPickup.avsc": (&OrderReadyForPickup{}).Schema(),
		"fleet/CourierAssigned.avsc":     (&CourierAssigned{}).Schema(),
		"fleet/DispatchFailed.avsc":      (&DispatchFailed{}).Schema(),
		"fleet/TripStarted.avsc":         (&TripStarted{}).Schema(),
		"fleet/TripCompleted.avsc":       (&TripCompleted{}).Schema(),
	}
	for file, generated := range cases {
		raw, err := os.ReadFile(filepath.Join(contractsDir, filepath.FromSlash(file)))
		if err != nil {
			t.Fatalf("read %s: %v", file, err)
		}
		contract, err := avro.ParseBytes(raw)
		if err != nil {
			t.Fatalf("parse %s: %v", file, err)
		}
		if contract.Fingerprint() != generated.Fingerprint() {
			t.Errorf("%s: generated struct is out of date; run the generate target", file)
		}
	}
}
