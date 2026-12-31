const Shipment = require("../models/Shipment");
const Vendor = require("../models/Vendor");
const geminiService = require("../services/geminiService");
const { toApiShipment, toApiVendor } = require("../services/serializers");

const readVendors = async () => (await Vendor.find().sort({ vendorId: 1 }).lean()).map(toApiVendor);

function answerError(res, name, error) {
  console.error(`[${name}] error:`, error.message);
  if (error.message.includes("GEMINI_API_KEY is not configured")) {
    return res.status(503).json({ error: "Service unavailable: Missing AI configuration" });
  }
  res.status(500).json({ error: error.message || "The analysis failed" });
}

// Takes only the ID of the shipment and of the leg. What the model gets to see comes from the
// database, so a browser cannot make up a delay.
const analyzeShipmentBlame = async (req, res) => {
  try {
    const legId = req.body?.leg_id;
    if (typeof legId !== "string") return res.status(400).json({ error: "leg_id is required" });
    const found = await Shipment.findOne({ shipmentId: req.params.id }).lean();
    const shipment = found && toApiShipment(found);
    const leg = shipment?.legs.find((l) => l.leg_id === legId);
    if (!leg) return res.status(404).json({ error: `Unknown leg: ${req.params.id}, ${legId}` });
    res.json(await geminiService.runBlameTrace({ shipment, leg, vendors: await readVendors() }));
  } catch (error) {
    answerError(res, "analyzeShipmentBlame", error);
  }
};

const analyzeVendors = async (req, res) => {
  try {
    res.json(await geminiService.runVendorAnalysis(await readVendors()));
  } catch (error) {
    answerError(res, "analyzeVendors", error);
  }
};

module.exports = {
  analyzeShipmentBlame,
  analyzeVendors,
};
