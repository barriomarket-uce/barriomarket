// Package schema validates telemetry against the JSON Schema of libs/contracts/mqtt (Mosquitto does
// not validate payloads). telemetry.schema.json is a copy of the contract, because go:embed cannot read
// outside the module; TestSchemaMatchesContract fails when it drifts and refreshes it with
// UPDATE_CONTRACTS=1.
package schema

import (
	"bytes"
	_ "embed"
	"fmt"

	"github.com/santhosh-tekuri/jsonschema/v6"
)

const telemetryFile = "telemetry.schema.json"

//go:embed telemetry.schema.json
var telemetry []byte

// Validator holds the compiled schema.
type Validator struct{ schema *jsonschema.Schema }

// NewValidator compiles the schema.
func NewValidator() (*Validator, error) {
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(telemetry))
	if err != nil {
		return nil, fmt.Errorf("parse %s: %w", telemetryFile, err)
	}
	c := jsonschema.NewCompiler()
	c.AssertFormat()
	url := "mem:///" + telemetryFile
	if err := c.AddResource(url, doc); err != nil {
		return nil, fmt.Errorf("add %s: %w", telemetryFile, err)
	}
	sch, err := c.Compile(url)
	if err != nil {
		return nil, fmt.Errorf("compile %s: %w", telemetryFile, err)
	}
	return &Validator{schema: sch}, nil
}

// Telemetry checks a payload of couriers/{courierId}/telemetry.
func (v *Validator) Telemetry(payload []byte) error {
	inst, err := jsonschema.UnmarshalJSON(bytes.NewReader(payload))
	if err != nil {
		return fmt.Errorf("invalid JSON: %w", err)
	}
	return v.schema.Validate(inst)
}
