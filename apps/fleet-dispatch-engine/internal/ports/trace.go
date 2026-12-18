package ports

// Trace links a trip and the events it publishes to the request that caused them (BM-31).
type Trace struct {
	// CorrelationID follows one request across the services; it is inherited from the
	// OrderReadyForPickup that created the trip.
	CorrelationID string
	// CausationID is the eventId of the OrderReadyForPickup that created the trip.
	CausationID string
}
