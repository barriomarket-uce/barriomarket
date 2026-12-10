package domain

import "fmt"

// GeoPoint is a WGS84 position.
type GeoPoint struct {
	Lat float64
	Lon float64
}

// Validate checks that the coordinates are within the WGS84 range.
func (p GeoPoint) Validate() error {
	if p.Lat < -90 || p.Lat > 90 || p.Lon < -180 || p.Lon > 180 {
		return fmt.Errorf("%w: lat=%v lon=%v", ErrInvalidGeoPoint, p.Lat, p.Lon)
	}
	return nil
}
