export async function initializeRequiredIndexes(models) {
  if (!Array.isArray(models) || models.length === 0)
    throw new TypeError("A non-empty list of required models is required.");

  const initialized = [];
  for (const model of models) {
    const name = model?.modelName || model?.name || "UnknownModel";
    if (typeof model?.createIndexes !== "function")
      throw new TypeError("Required index initialization is unavailable for " + name + ".");
    try {
      // createIndexes explicitly builds declared indexes even if Mongoose autoIndex is disabled.
      // It does not remove existing indexes, unlike syncIndexes().
      await model.createIndexes();
      initialized.push(name);
    } catch (cause) {
      const error = new Error("Required database indexes could not be initialized for " + name + ".", { cause });
      error.code = "REQUIRED_INDEX_INITIALIZATION_FAILED";
      error.modelName = name;
      throw error;
    }
  }
  return initialized;
}
