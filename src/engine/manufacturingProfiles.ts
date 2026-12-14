export const applicationTypes = ["product", "service", "hybrid", "booking", "custom"] as const;
export type ManufacturingType = typeof applicationTypes[number];

export interface ManufacturingProfile {
  key: string;
  name: string;
  industry: string;
  description: string;
  applicationType: ManufacturingType;
  providerRole: string;
  accent: string;
  icon: string;
  layout: "grid" | "list";
  categories: { name: string; subcategory: string; examples: string[] }[];
}

export const manufacturingProfiles = [
  {
    key: "goudhan", name: "Goudhan", industry: "Panchagavya products", applicationType: "product",
    description: "Explore Panchagavya goods from producers and local sellers.",
    providerRole: "Seller", accent: "#795026", icon: "leaf", layout: "grid",
    categories: [
      { name: "Ritual essentials", subcategory: "Incense and lamps", examples: ["Panchagavya incense", "Handmade diya set"] },
      { name: "Garden supplies", subcategory: "Soil care", examples: ["Cow-dung compost"] }
    ]
  },
  {
    key: "topicwise", name: "TopicWise", industry: "Education and tutoring", applicationType: "booking",
    description: "Find tutors and lessons by subject and learning goal.",
    providerRole: "Tutor", accent: "#394f98", icon: "education", layout: "list",
    categories: [
      { name: "Mathematics", subcategory: "Algebra", examples: ["Algebra foundations", "Practice with equations"] },
      { name: "Languages", subcategory: "Reading", examples: ["Reading comprehension"] }
    ]
  },
  {
    key: "panditonline", name: "PanditOnline", industry: "Religious services", applicationType: "booking",
    description: "Browse religious ceremonies and the practitioners who lead them.",
    providerRole: "Pandit", accent: "#894732", icon: "lamp", layout: "list",
    categories: [
      { name: "Household ceremonies", subcategory: "Home blessings", examples: ["Griha Pravesh"] },
      { name: "Festival services", subcategory: "Seasonal puja", examples: ["Lakshmi Puja"] }
    ]
  },
  {
    key: "cateringhub", name: "CateringHub", industry: "Catering and event food", applicationType: "hybrid",
    description: "Compare sample catering packages and event menus.",
    providerRole: "Caterer", accent: "#814268", icon: "catering", layout: "grid",
    categories: [
      { name: "Event catering", subcategory: "Buffet service", examples: ["Seasonal wedding buffet"] },
      { name: "Prepared menus", subcategory: "Group meal packages", examples: ["Office lunch boxes"] }
    ]
  },
  {
    key: "homenursehub", name: "HomeNurseHub", industry: "Home healthcare", applicationType: "service",
    description: "Explore a directory layout for home care providers.",
    providerRole: "Care provider", accent: "#21636f", icon: "care", layout: "list",
    categories: [
      { name: "Home support", subcategory: "Companionship", examples: ["In-home companionship"] },
      { name: "Care directory", subcategory: "Provider profiles", examples: ["Home nursing provider profile"] }
    ]
  },
  {
    key: "homeservicehub", name: "HomeServiceHub", industry: "Repair and maintenance", applicationType: "booking",
    description: "Explore trades and common repair jobs for the home.",
    providerRole: "Technician", accent: "#344979", icon: "repair", layout: "list",
    categories: [
      { name: "Plumbing", subcategory: "Fixtures", examples: ["Leaking tap repair"] },
      { name: "Electrical", subcategory: "Lighting", examples: ["Light fixture replacement"] }
    ]
  },
  {
    key: "farmdirect", name: "FarmDirect", industry: "Agricultural products", applicationType: "product",
    description: "Browse seasonal harvests and pantry goods from growers.",
    providerRole: "Grower", accent: "#436331", icon: "farm", layout: "grid",
    categories: [
      { name: "Fresh produce", subcategory: "Seasonal vegetables", examples: ["Mixed vegetable crate"] },
      { name: "Grains and pulses", subcategory: "Millets", examples: ["Finger millet"] }
    ]
  },
  {
    key: "eventhub", name: "EventHub", industry: "Event vendors", applicationType: "hybrid",
    description: "Explore vendors, hire packages and production services for events.",
    providerRole: "Event vendor", accent: "#624598", icon: "event", layout: "grid",
    categories: [
      { name: "Event services", subcategory: "Photography", examples: ["Reception photography"] },
      { name: "Hire packages", subcategory: "Sound and lighting", examples: ["Stage lighting package"] }
    ]
  },
  {
    key: "artisanhub", name: "ArtisanHub", industry: "Artisan and manufacturer goods", applicationType: "product",
    description: "Browse small-batch goods from makers and workshops.",
    providerRole: "Maker", accent: "#914637", icon: "artisan", layout: "grid",
    categories: [
      { name: "Homewares", subcategory: "Ceramics", examples: ["Wheel-thrown serving bowl"] },
      { name: "Textiles", subcategory: "Handwoven fabrics", examples: ["Cotton table runner"] }
    ]
  },
  {
    key: "consultanthub", name: "ConsultantHub", industry: "Professional consulting", applicationType: "booking",
    description: "Compare consulting specialties and example engagement formats.",
    providerRole: "Consultant", accent: "#265f59", icon: "consulting", layout: "list",
    categories: [
      { name: "Operations", subcategory: "Process design", examples: ["Operations discovery session"] },
      { name: "Technology", subcategory: "Digital strategy", examples: ["Digital planning workshop"] }
    ]
  }
] satisfies ManufacturingProfile[];
