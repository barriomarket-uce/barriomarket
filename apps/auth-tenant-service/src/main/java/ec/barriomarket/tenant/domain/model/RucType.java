package ec.barriomarket.tenant.domain.model;

/** Kind of Ecuadorian taxpayer, given by the third digit of the RUC. */
public enum RucType {
    /** Third digit 0-5: natural person (cédula + 001). */
    NATURAL_PERSON,
    /** Third digit 9: private company. */
    PRIVATE_COMPANY,
    /** Third digit 6: public entity. */
    PUBLIC_ENTITY
}
