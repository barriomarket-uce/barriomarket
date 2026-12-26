// Package events holds the Avro records exchanged on Kafka, generated with avrogen from the
// contracts in libs/contracts/avro (do not edit the *.gen.go files by hand). Regenerate with:
//
//	npx nx run fleet-dispatch-engine:generate
package events

//go:generate go tool -modfile=../../../../tools.mod avrogen -pkg events -o order_events.gen.go -tags json:camel -encoders -fullschema ../../../../../../libs/contracts/avro/order/OrderReadyForPickup.avsc
//go:generate go tool -modfile=../../../../tools.mod avrogen -pkg events -o fleet_events.gen.go -tags json:camel -encoders -fullschema ../../../../../../libs/contracts/avro/fleet/CourierAssigned.avsc ../../../../../../libs/contracts/avro/fleet/DispatchFailed.avsc ../../../../../../libs/contracts/avro/fleet/TripStarted.avsc ../../../../../../libs/contracts/avro/fleet/TripCompleted.avsc
