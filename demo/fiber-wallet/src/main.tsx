import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ccc } from "@ckb-ccc/connector-react";
import { App } from "./App";
import "./styles.css";

const client = new ccc.ClientPublicTestnet();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ccc.Provider defaultClient={client}>
      <App />
    </ccc.Provider>
  </StrictMode>,
);
