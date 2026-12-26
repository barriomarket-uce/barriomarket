// Package schema validates MQTT payloads against the JSON Schemas of libs/contracts/mqtt
// (Mosquitto does not validate payloads). The *.schema.json files are copies of the contracts,
// because go:embed cannot read outside the module; TestSchemasMatchContracts fails when they drift
// and refreshes them with UPDATE_CONTRACTS=1.
package schema

import (
	"bytes"
	"embed"
	"fmt"

	"github.com/santhosh-tekuri/jsonschema/v6"
)

//go:embed *.schema.json
var files embed.FS

// Name identifies a payload schema.
type Name string

const (
	Telemetry     Name = "telemetry"
	Status        Name = "status"
	Offer         Name = "offer"
	OfferResponse Name = "offer-response"
	TripEvent     Name = "trip-event"
)

// All lists the schemas of libs/contracts/mqtt.
var All = []Name{Telemetry, Status, Offer, OfferResponse, TripEvent}

// FileName returns the contract file of a schema.
func (n Name) FileName() string { return string(n) + ".schema.json" }

// Validator holds the compiled schemas.
type Validator struct {
	schemas map[Name]*jsonschema.Schema
}

// NewValidator compiles every schema (format assertions such as uuid and date-time enabled).
func NewValidator() (*Validator, error) {
	c := jsonschema.NewCompiler()
	c.AssertFormat()
	v := &Validator{schemas: map[Name]*jsonschema.Schema{}}
	for _, n := range All {
		raw, err := files.ReadFile(n.FileName())
		if err != nil {
			return nil, err
		}
		doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(raw))
		if err != nil {
			return nil, fmt.Errorf("parse %s: %w", n.FileName(), err)
		}
		url := "mem:///" + n.FileName()
		if err := c.AddResource(url, doc); err != nil {
			return nil, fmt.Errorf("add %s: %w", n.FileName(), err)
		}
		sch, err := c.Compile(url)
		if err != nil {
			return nil, fmt.Errorf("compile %s: %w", n.FileName(), err)
		}
		v.schemas[n] = sch
	}
	return v, nil
}

// Validate checks a JSON payload against a schema.
func (v *Validator) Validate(n Name, payload []byte) error {
	sch, ok := v.schemas[n]
	if !ok {
		return fmt.Errorf("unknown schema %q", n)
	}
	inst, err := jsonschema.UnmarshalJSON(bytes.NewReader(payload))
	if err != nil {
		return fmt.Errorf("invalid JSON: %w", err)
	}
	return sch.Validate(inst)
}
