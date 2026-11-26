import { describe, expect, it } from "vitest";
import { LLM_TASKS, MODEL_CAPABILITIES, resolveTaskModel } from "./models";
import { LLM_PRICING } from "./pricing";

describe("resolveTaskModel", () => {
  it("routes extraction tasks to Haiku and reasoning tasks to Opus by default", () => {
    expect(resolveTaskModel("profile_extract", {}).model).toBe("claude-haiku-5-5");
    expect(resolveTaskModel("job_normalize", {}).model).toBe("claude-haiku-5-5");
    expect(resolveTaskModel("job_score", {}).model).toBe("claude-opus-5-5");
    expect(resolveTaskModel("cover_letter", {}).model).toBe("claude-opus-5-5");
    expect(resolveTaskModel("job_score", {}).source).toBe("default");
  });

  it("applies group env, then task env, then explicit override", () => {
    const env = {
      LLM_MODEL_EXTRACT: "claude-sonnet-5-5",
      LLM_MODEL_JOB_NORMALIZE: "claude-opus-5-5",
    };
    expect(resolveTaskModel("profile_extract", env)).toMatchObject({
      model: "claude-sonnet-5-5",
      source: "group-env",
    });
    expect(resolveTaskModel("job_normalize", env)).toMatchObject({
      model: "claude-opus-5-5",
      source: "task-env",
    });
    expect(resolveTaskModel("job_normalize", env, "claude-haiku-5-5")).toMatchObject({
      model: "claude-haiku-5-5",
      source: "override",
    });
  });

  it("ignores blank values", () => {
    expect(resolveTaskModel("job_score", { LLM_MODEL_JOB_SCORE: "  " }).source).toBe("default");
  });

  it("rejects unknown models instead of logging calls with no price", () => {
    expect(() => resolveTaskModel("job_score", { LLM_MODEL_REASON: "gpt-9" })).toThrow(
      /LLM_MODEL_REASON.*unknown model/,
    );
  });

  it("gives every task an effort level and every model a price and capabilities", () => {
    for (const task of LLM_TASKS) {
      const resolved = resolveTaskModel(task, {});
      expect(resolved.effort).toBeTruthy();
      expect(resolved.maxTokens).toBeGreaterThan(0);
    }
    for (const model of Object.keys(MODEL_CAPABILITIES)) {
      expect(LLM_PRICING).toHaveProperty(model);
    }
  });
});
