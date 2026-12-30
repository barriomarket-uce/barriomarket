package ec.barriomarket.payment;

import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.stream.Stream;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.classes;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static com.tngtech.archunit.library.dependencies.SlicesRuleDefinition.slices;
import static org.assertj.core.api.Assertions.assertThat;

/** Hexagonal rules (ADR-002, REQ-10): adapters -> ports/application -> domain. */
class ArchitectureTest {

    private static final String BASE = "ec.barriomarket.payment";
    private static final String DOMAIN = BASE + ".domain..";
    private static final String PORTS = BASE + ".ports..";
    private static final String APPLICATION = BASE + ".application..";
    private static final String ADAPTERS = BASE + ".adapters..";
    private static final String AVRO_EVENTS = BASE + ".events.v1..";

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
                        "io.confluent..", "ec.barriomarket.shared..", PORTS, APPLICATION,
                        ADAPTERS, AVRO_EVENTS)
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
        noClasses().that().resideOutsideOfPackages(ADAPTERS, AVRO_EVENTS)
                .should().dependOnClassesThat().resideInAnyPackage(ADAPTERS, AVRO_EVENTS)
                .check(classes);
    }

    /** The real gateway would be another company: its records are not data of the service. */
    @Test
    void onlyTheSimulatorKnowsItsTable() throws IOException {
        try (Stream<Path> sources = Files.walk(Path.of("src/main/java"))) {
            assertThat(sources.filter(Files::isRegularFile).filter(ArchitectureTest::namesTheTableOfTheSimulator)
                    .map(path -> path.getFileName().toString())).containsExactly("SimulatedPaymentGateway.java");
        }
        noClasses().that().resideOutsideOfPackages(BASE + ".adapters.out.gateway", BASE + ".adapters.config")
                .should().dependOnClassesThat().resideInAPackage(BASE + ".adapters.out.gateway")
                .check(classes);
    }

    private static boolean namesTheTableOfTheSimulator(Path source) {
        try {
            return Files.readString(source).contains("simulated_gateway_charges");
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** The card becomes a TestCard in the REST adapter, and its data goes no further. */
    @Test
    void onlyTheRestAdapterReadsTheBodyOfTheRequest() {
        noClasses().that().resideOutsideOfPackage(BASE + ".adapters.in.rest..")
                .should().dependOnClassesThat().resideInAnyPackage("jakarta.servlet..", BASE + ".adapters.in.rest..")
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
