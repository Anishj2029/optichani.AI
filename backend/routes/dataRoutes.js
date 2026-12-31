const express = require("express");
const { listShipments, getShipment, listVendors, listVendorLegs, listEvents } = require("../controllers/dataController");
const { listCauses, listEvidence, listLog, listRisk, listSignals, listSources } = require("../controllers/pipelineController");

const router = express.Router();

router.get("/shipments", listShipments);
router.get("/shipments/:id", getShipment);
router.get("/vendors", listVendors);
router.get("/vendors/:id/legs", listVendorLegs);
router.get("/events", listEvents);
router.get("/evidence", listEvidence);
router.get("/signals", listSignals);
router.get("/causes", listCauses);
router.get("/risk", listRisk);
router.get("/pipeline/log", listLog);
router.get("/pipeline/sources", listSources);

module.exports = router;
