package ec.barriomarket.order.domain.model;

import ec.barriomarket.order.domain.exception.InvalidOrderException;

/** WGS84 coordinate. */
public record GeoPoint(double lat, double lon) {

    public GeoPoint {
        if (Double.isNaN(lat) || lat < -90 || lat > 90) {
            throw new InvalidOrderException("Latitude must be between -90 and 90: " + lat);
        }
        if (Double.isNaN(lon) || lon < -180 || lon > 180) {
            throw new InvalidOrderException("Longitude must be between -180 and 180: " + lon);
        }
    }
}
