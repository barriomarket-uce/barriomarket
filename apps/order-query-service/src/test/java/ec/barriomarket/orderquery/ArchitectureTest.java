package ec.barriomarket.orderquery;

import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.classes;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static com.tngtech.archunit.library.dependencies.SlicesRuleDefinition.slices;

/** Hexagonal rules (ADR-002, REQ-10): adapters -> ports/application -> domain. */
class ArchitectureTest {

    private static final String BASE = "ec.barriomarket.orderquery";
    private static final String DOMAIN = BASE + ".domain..";
    private static final String PORTS = BASE + ".ports..";
    private static final String APPLICATION = BASE + ".application..";
    private static final String ADAPTERS = BASE + ".adapters..";
    /** Events consumed from order-events, order-ready-topic and fleet-events (generated from libs/contracts/avro). */
    private static final String ORDER_AVRO_EVENTS = "ec.barriomarket.order.events.v1..";
    private static final String FLEET_AVRO_EVENTS = "ec.barriomarket.fleet.events.v1..";

    private static JavaClasses classes;

    @BeforeAll
    static void importClasses() {
        classes = new ClassFileImporter()
                .withImportOption(ImportOption.Predefined.DO_NOT_INCLUDE_TESTS)
                .importPackages(BASE);
    }

    @Test
    void domainIsFrameworkFree() {
        noClasses().that().resideInAPackage(DOMAIN)
                .should().dependOnClassesThat().resideInAnyPackage(
                        "org.springframework..", "jakarta..", "org.apache.kafka..", "org.apache.avro..",
                        "io.confluent..", "com.fasterxml..", "io.micrometer..", "ec.barriomarket.shared..",
                        PORTS, APPLICATION, ADAPTERS, ORDER_AVRO_EVENTS, FLEET_AVRO_EVENTS)
                .check(classes);
    }

    @Test
    void portsDependOnlyOnDomain() {
        classes().that().resideInAPackage(PORTS)
                .should().onlyDependOnClassesThat().resideInAnyPackage(DOMAIN, PORTS, "java..")
                .check(classes);
    }

    @Test
    void applicationDependsOnlyOnDomainAndPorts() {
        classes().that().resideInAPackage(APPLICATION)
                .should().onlyDependOnClassesThat().resideInAnyPackage(DOMAIN, PORTS, APPLICATION, "java..")
                .check(classes);
    }

    @Test
    void applicationHasNoSpringAnnotations() {
        noClasses().that().resideInAPackage(APPLICATION)
                .should().beAnnotatedWith(org.springframework.stereotype.Component.class)
                .orShould().beMetaAnnotatedWith(org.springframework.stereotype.Component.class)
                .orShould().beAnnotatedWith(org.springframework.transaction.annotation.Transactional.class)
                .check(classes);
    }

    @Test
    void onlyAdaptersUseAdaptersAndAvroClasses() {
        noClasses().that().resideOutsideOfPackages(ADAPTERS)
                .should().dependOnClassesThat().resideInAnyPackage(ADAPTERS, ORDER_AVRO_EVENTS, FLEET_AVRO_EVENTS)
                .check(classes);
    }

    @Test
    void transactionalDecoratorsLiveInAdaptersConfig() {
        classes().that().haveSimpleNameStartingWith("Transactional").and().haveSimpleNameEndingWith("UseCase")
                .should().resideInAPackage(BASE + ".adapters.config")
                .check(classes);
    }

    @Test
    void layersAreFreeOfCycles() {
        slices().matching(BASE + ".(*)..").should().beFreeOfCycles().check(classes);
    }

    @Test
    void adaptersAreFreeOfCycles() {
        slices().matching(BASE + ".adapters.(**)").should().beFreeOfCycles().check(classes);
    }
}
