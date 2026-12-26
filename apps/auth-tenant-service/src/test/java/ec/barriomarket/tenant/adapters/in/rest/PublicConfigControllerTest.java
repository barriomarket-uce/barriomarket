package ec.barriomarket.tenant.adapters.in.rest;

import ec.barriomarket.tenant.domain.model.PublicClientConfig;
import ec.barriomarket.tenant.ports.in.GetPublicConfigUseCase;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** The configuration is public, and it is the only path that skips the group check. */
@WebMvcTest(PublicConfigController.class)
@Import(PublicConfigControllerTest.Neighbour.class)
class PublicConfigControllerTest {

    @Autowired
    private MockMvc mvc;

    @MockitoBean
    private GetPublicConfigUseCase getPublicConfig;

    @BeforeEach
    void configuration() {
        when(getPublicConfig.get()).thenReturn(new PublicClientConfig("us-east-1", "us-east-1_TEST", "apiclient",
                "https://cognito-idp.us-east-1.amazonaws.com/"));
    }

    @Test
    void answersWithoutIdentityAndWithNothingElse() throws Exception {
        mvc.perform(get("/api/v1/config"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "max-age=60, public"))
                .andExpect(content().json("""
                        {"cognito": {"region": "us-east-1", "userPoolId": "us-east-1_TEST", "clientId": "apiclient",
                         "endpoint": "https://cognito-idp.us-east-1.amazonaws.com/"}}
                        """, org.springframework.test.json.JsonCompareMode.STRICT));
    }

    @Test
    void aPathBelowItIsStillDeniedWithoutGroups() throws Exception {
        mvc.perform(get("/api/v1/config/internal")).andExpect(status().isForbidden());
    }

    @RestController
    static class Neighbour {

        @GetMapping("/api/v1/config/internal")
        String internal() {
            return "never";
        }
    }
}
