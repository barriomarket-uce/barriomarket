package ec.barriomarket.orderquery.adapters.in.rest.dto;

import ec.barriomarket.orderquery.domain.model.GeoPoint;

public record GeoPointResponse(double lat, double lon) {

    static GeoPointResponse from(GeoPoint point) {
        return point == null ? null : new GeoPointResponse(point.lat(), point.lon());
    }
}
