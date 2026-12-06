import React from "react";
import { Composition } from "remotion";
import { Petrov, PETROV_DUR } from "./Petrov";

export const Root: React.FC = () => (
  <>
    <Composition id="Petrov" component={Petrov} width={1080} height={1920} fps={30} durationInFrames={PETROV_DUR} />
  </>
);
