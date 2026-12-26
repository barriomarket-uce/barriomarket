package domain

import "time"

// MaxClockLead is how far ahead of the server the clock of a device may be. A position from later
// than that is rejected: stored, it would make every correct position that follows look old.
const MaxClockLead = time.Minute

// Position is a GPS report of a courier. Speed (km/h) and Heading (degrees) are optional.
type Position struct {
	Lat     float64
	Lon     float64
	Ts      int64 // device time, epoch milliseconds
	Speed   *float64
	Heading *float64
}

// FromFuture reports whether the position is too far ahead of now.
func (p Position) FromFuture(now time.Time) bool {
	return p.Ts > now.Add(MaxClockLead).UnixMilli()
}

// Latency is the time from the device to at. It is negative when the clock of the device is ahead.
func (p Position) Latency(at time.Time) time.Duration {
	return time.Duration(at.UnixMilli()-p.Ts) * time.Millisecond
}

// PositionBuffer holds at most one position waiting to be sent to a client: the most recent one. A slow
// client misses the positions in between instead of delaying the others. It also makes the order in
// which the stored position and the live ones arrive irrelevant: only a later position than the last
// one sent is kept. It is not safe for concurrent use.
type PositionBuffer struct {
	pending *BufferedPosition
	lastTs  int64 // of the newest position offered so far
	any     bool
}

// BufferedPosition is a position and whether it was received live. A stored position, sent on
// connection, says nothing about the latency of the system.
type BufferedPosition struct {
	Position Position
	Live     bool
}

// Offer keeps the position if it is newer than every previous one and reports whether it did.
func (b *PositionBuffer) Offer(p BufferedPosition) bool {
	if b.any && p.Position.Ts <= b.lastTs {
		return false
	}
	b.any, b.lastTs, b.pending = true, p.Position.Ts, &p
	return true
}

// Take returns the waiting position and empties the buffer.
func (b *PositionBuffer) Take() (BufferedPosition, bool) {
	if b.pending == nil {
		return BufferedPosition{}, false
	}
	p := *b.pending
	b.pending = nil
	return p, true
}
