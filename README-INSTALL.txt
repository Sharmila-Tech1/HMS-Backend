Copy these files over the same paths in your project (folder structure is preserved), then:
  npm test          (156 tests should pass)
  npm run dev
Changed:  src/utils/paginate.js                          shared search + filter + paging
          src/modules/admin-profile/*                    lists use it; PUT /admin-profile/patients/:key; /superadmin/patients open to Admin
          src/modules/doctor-profiles/*                  list uses it
          tests/*                                        3 files (1 new, 2 updated for the intended changes)
          README.md, CareSphere.postman_collection.json  documented
