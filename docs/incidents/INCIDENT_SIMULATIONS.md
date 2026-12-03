# MediCore Incident Simulation Report

## Incident 1: Unauthorized patient record access

Scenario:
A user attempts to access a patient record belonging to another patient.

Expected controls:
- Authentication
- Role authorization
- Patient ownership validation
- Audit event recording

Evidence to collect:
- Request and response
- HTTP status
- Relevant audit record
- Test result

## Incident 2: Appointment scheduling conflict

Scenario:
Two booking requests attempt to reserve the same provider time slot.

Expected controls:
- Provider availability validation
- Overlap detection
- Database-level concurrency protection
- Conflict response

Evidence to collect:
- Both booking requests
- Final appointment records
- Conflict response
- Automated test output

## Incident 3: Delayed notifications

Scenario:
An appointment notification is delayed.

Expected controls:
- Retry strategy
- Failure logging
- Queue monitoring
- No duplicate appointment creation

## Incident 4: Database outage

Scenario:
The PostgreSQL service becomes unavailable.

Expected controls:
- Health check reports unhealthy
- API returns a controlled error
- Database recovery procedure
- Backup restoration evidence

## Incident 5: Incorrect laboratory association

Scenario:
A laboratory result is associated with the wrong patient or order.

Expected controls:
- Encounter and patient relationship validation
- Order ownership validation
- Audit trail
- Rejection of inconsistent associations

## Conclusion

Record the actual test result, observed behavior, evidence and
corrective action for each simulation. Do not mark a scenario
passed until it has been executed and verified.
