package ec.barriomarket.orderquery.domain.model;

/** What a reader may see: a customer their own orders, a tenant member (owner or staff) the tenant's. */
public enum ViewerRole {
    CUSTOMER,
    TENANT_MEMBER
}
