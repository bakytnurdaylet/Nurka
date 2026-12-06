import React from "react";
import { Composition } from "remotion";
import { Emu, EMU_DUR } from "./Emu";

export const Root: React.FC = () => (
  <>
    <Composition id="Emu" component={Emu} width={1080} height={1920} fps={30} durationInFrames={EMU_DUR} />
  </>
);
