// Package events holds the Avro records read from Kafka, generated with avrogen from the contracts in
// libs/contracts/avro (do not edit the *.gen.go files by hand). Regenerate with:
//
//	npx nx run tracking-service:generate
package events

//go:generate go tool -modfile=../../../../tools.mod avrogen -pkg events -o fleet_events.gen.go -tags json:camel -encoders -fullschema ../../../../../../libs/contracts/avro/fleet/TripStarted.avsc ../../../../../../libs/contracts/avro/fleet/TripCompleted.avsc
